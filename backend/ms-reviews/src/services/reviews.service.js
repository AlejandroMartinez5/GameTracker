const reviewsRepository = require("../repositories/reviews.repository");
const gamesClient = require("../clients/games.client");
const friendsClient = require("../clients/friends.client");
const authClient = require("../clients/auth.client");
const events = require("../utils/events.util");
const {
  getPaginationParams,
  buildPaginationMeta
} = require("../utils/pagination.util");

const REVIEW_EDIT_LIMIT_MINUTES =
  Number(process.env.REVIEW_EDIT_LIMIT_MINUTES) || 30;
const MAX_TITLE_LENGTH = 150;
const MAX_INTEGER = 2147483647;
const REVIEW_SORTS = new Set(["recent", "oldest", "likes"]);

const createError = (message, status) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const parseId = (value, fieldName) => {
  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > MAX_INTEGER) {
    throw createError(`${fieldName} debe ser un entero mayor a 0`, 400);
  }

  return parsed;
};

const validateReviewData = ({ rating, title, content }) => {
  const parsedRating = Number(rating);

  if (
    rating === undefined ||
    rating === null ||
    rating === "" ||
    !Number.isInteger(parsedRating) ||
    parsedRating < 1 ||
    parsedRating > 5
  ) {
    throw createError("La calificación debe ser un entero entre 1 y 5", 400);
  }

  if (typeof content !== "string" || !content.trim()) {
    throw createError("El contenido de la reseña es obligatorio", 400);
  }

  if (title !== undefined && title !== null && typeof title !== "string") {
    throw createError("El título debe ser texto", 400);
  }

  if (title && title.trim().length > MAX_TITLE_LENGTH) {
    throw createError(`El título no puede superar ${MAX_TITLE_LENGTH} caracteres`, 400);
  }

  return {
    rating: parsedRating,
    title: title?.trim() || null,
    content: content.trim()
  };
};

const isOwner = (review, user) => review.auth_id === user.authId;

const isWithinEditWindow = (review) => {
  const elapsedMinutes = (Date.now() - new Date(review.created_at).getTime()) / (1000 * 60);

  return elapsedMinutes <= REVIEW_EDIT_LIMIT_MINUTES;
};

const canEditReview = (review, user) => {
  return isOwner(review, user) && isWithinEditWindow(review);
};

const parseReviewSort = (sort) => {
  if (sort === undefined || sort === null || sort === "") return "likes";

  if (!REVIEW_SORTS.has(sort)) {
    throw createError("sort debe ser uno de: recent, oldest, likes", 400);
  }

  return sort;
};

const getExistingReview = async (reviewId) => {
  const review = await reviewsRepository.findById(parseId(reviewId, "reviewId"));

  if (!review) {
    throw createError("Reseña no encontrada", 404);
  }

  return review;
};

const ensureGameExists = async ({ igdbId, token }) => {
  const knownReviews = await reviewsRepository.countByGameId(igdbId);

  if (knownReviews > 0) {
    return;
  }

  await gamesClient.assertGameExists({ igdbId, token });
};

const createReview = async (
  { igdbId, rating, title, content, image = null },
  user,
  { token } = {}
) => {
  const parsedIgdbId = parseId(igdbId, "igdbId");
  const data = validateReviewData({ rating, title, content });

  const existing = await reviewsRepository.findByUserAndGame({
    authId: user.authId,
    igdbId: parsedIgdbId
  });

  if (existing) {
    throw createError("Ya tienes una reseña para este videojuego", 409);
  }

  await ensureGameExists({ igdbId: parsedIgdbId, token });

  try {
    const review = await reviewsRepository.createReview({
      authId: user.authId,
      igdbId: parsedIgdbId,
      ...data,
      image
    });

    events.publishReviewCreated({ review });

    return review;
  } catch (error) {
    if (error.code === "23505") {
      throw createError("Ya tienes una reseña para este videojuego", 409);
    }

    throw error;
  }
};

const parseBooleanQuery = (value, fieldName) => {
  if (value === undefined || value === null || value === "") return false;
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  throw createError(`${fieldName} debe ser true o false`, 400);
};

const getReviewsByGame = async (igdbId, paginationQuery, user = null, token = null) => {
  const parsedIgdbId = parseId(igdbId, "igdbId");
  const paginationParams = getPaginationParams(paginationQuery);
  const sort = parseReviewSort(paginationQuery?.sort);
  const friendsOnly = parseBooleanQuery(paginationQuery?.friendsOnly, "friendsOnly");
  const authorQuery = typeof paginationQuery?.author === "string"
    ? paginationQuery.author.trim()
    : "";

  if ((friendsOnly || authorQuery) && (!user?.authId || !token)) {
    throw createError("Debes iniciar sesión para filtrar reseñas", 401);
  }

  const [friendAuthIds, matchingUsers] = await Promise.all([
    friendsOnly ? friendsClient.getFriendAuthIds({ authId: user.authId, token }) : null,
    authorQuery ? authClient.searchUsers({ query: authorQuery, token }) : null
  ]);

  let authorIds = null;
  if (friendsOnly || authorQuery) {
    const friendIds = friendsOnly ? friendAuthIds : null;
    const userIds = authorQuery ? matchingUsers.map((matchedUser) => matchedUser.authId) : null;
    authorIds = friendIds && userIds
      ? friendIds.filter((friendId) => userIds.includes(friendId))
      : (friendIds || userIds);
  }

  const hasExplicitSort = paginationQuery?.sort !== undefined && paginationQuery?.sort !== null && paginationQuery.sort !== "";
  const findReviews = authorIds === null
    ? (!hasExplicitSort && sort === "likes"
      ? reviewsRepository.findByGameId(parsedIgdbId, paginationParams, user?.authId || null)
      : reviewsRepository.findByGameId(
        parsedIgdbId,
        paginationParams,
        user?.authId || null,
        sort
      ))
    : reviewsRepository.findByGameId(
      parsedIgdbId,
      paginationParams,
      user?.authId || null,
      sort,
      authorIds
    );

  const [summary, reviews] = await Promise.all([
    authorIds === null
      ? reviewsRepository.getGameRatingSummary(parsedIgdbId)
      : reviewsRepository.getGameRatingSummary(parsedIgdbId, authorIds),
    findReviews
  ]);

  return {
    reviews,
    summary: {
      totalReviews: summary.total_reviews,
      averageRating: summary.average_rating
    },
    pagination: buildPaginationMeta({
      page: paginationParams.page,
      limit: paginationParams.limit,
      total: summary.total_reviews
    })
  };
};

const getReviewsByUser = async (authId, paginationQuery) => {
  if (!authId || !authId.trim()) {
    throw createError("El authId es obligatorio", 400);
  }

  const paginationParams = getPaginationParams(paginationQuery);
  const total = await reviewsRepository.countByUser(authId);
  const sort = parseReviewSort(paginationQuery?.sort);
  const reviews = await reviewsRepository.findByUser(authId, paginationParams, sort);

  return {
    reviews,
    pagination: buildPaginationMeta({
      page: paginationParams.page,
      limit: paginationParams.limit,
      total
    })
  };
};

const getReviewById = async (reviewId) => {
  return getExistingReview(reviewId);
};

const getUserReviewsSummary = async (authId) => {
  if (!authId || !authId.trim()) {
    throw createError("El authId es obligatorio", 400);
  }

  const [reviewsCount, totalLikesReceived] = await Promise.all([
    reviewsRepository.countByUser(authId),
    reviewsRepository.countLikesReceivedByUser(authId)
  ]);

  return { authId, reviewsCount, totalLikesReceived };
};

const getAdminStats = async (query = {}) => {
  return reviewsRepository.getAdminStats(query);
};

const updateReview = async (
  reviewId,
  { rating, title, content, image = null },
  user
) => {
  const review = await getExistingReview(reviewId);

  if (!isOwner(review, user)) {
    throw createError("Solo el autor puede editar su reseña", 403);
  }

  if (!isWithinEditWindow(review)) {
    throw createError(
      `Solo puedes editar tu reseña durante los primeros ${REVIEW_EDIT_LIMIT_MINUTES} minutos`,
      403
    );
  }

  const data = validateReviewData({ rating, title, content });

  const updatedReview = await reviewsRepository.updateReview({
    reviewId: review.id,
    ...data
  });

  if (!image) {
    return updatedReview;
  }

  return reviewsRepository.updateReviewImageData({
    reviewId: review.id,
    image
  });
};

const deleteReview = async (reviewId, user) => {
  const review = await getExistingReview(reviewId);

  if (!isOwner(review, user) && user.role !== "ADMIN") {
    throw createError("No tienes permisos para eliminar esta reseña", 403);
  }

  await reviewsRepository.deleteReview(review.id);

  events.publishReviewDeleted({ review, actorAuthId: user.authId });
  events.publishReviewDeletedForAchievements({ review });

  return { message: "Reseña eliminada correctamente" };
};

const removeReviewImage = async (reviewId, user) => {
  const review = await getExistingReview(reviewId);

  if (!isOwner(review, user) && user.role !== "ADMIN") {
    throw createError("No tienes permisos para quitar esta imagen", 403);
  }

  const updatedReview = await reviewsRepository.updateReviewImage({
    reviewId: review.id,
    imageUrl: null
  });

  events.publishReviewImageRemoved({
    review,
    actorAuthId: user.authId
  });

  return { reviewId: review.id, imageUrl: null, review: updatedReview };
};

const addReviewImage = async (reviewId, image, user) => {
  const review = await getExistingReview(reviewId);

  if (!isOwner(review, user)) {
    throw createError("Solo el autor puede cambiar la imagen", 403);
  }

  return reviewsRepository.updateReviewImageData({
    reviewId: review.id,
    image
  });
};

const getReviewImage = async (reviewId) => {
  const review = await getExistingReview(reviewId);
  const image = await reviewsRepository.getReviewImage(review.id);

  if (!image) {
    throw createError("La reseña no tiene imagen", 404);
  }

  return image;
};

const likeReview = async (reviewId, user) => {
  const review = await getExistingReview(reviewId);

  const like = await reviewsRepository.likeReview({
    reviewId: review.id,
    authId: user.authId
  });

  if (!like) {
    return { message: "Ya habías dado like a esta reseña" };
  }

  events.publishReviewLiked({ review, actorAuthId: user.authId });

  return { message: "Like agregado correctamente" };
};

const unlikeReview = async (reviewId, user) => {
  const removedLike = await reviewsRepository.unlikeReview({
    reviewId: parseId(reviewId, "reviewId"),
    authId: user.authId
  });

  if (!removedLike) {
    throw createError("No habías dado like a esta reseña", 404);
  }

  if (removedLike.owner_auth_id) {
    events.publishReviewUnliked({
      ownerAuthId: removedLike.owner_auth_id,
      actorAuthId: user.authId,
      reviewId: removedLike.review_id,
      igdbId: removedLike.igdb_id
    });
  }

  return { message: "Like eliminado correctamente" };
};

const getReviewLikes = async (reviewId) => {
  const review = await getExistingReview(reviewId);
  const likesCount = await reviewsRepository.countLikes(review.id);

  return { reviewId: review.id, likesCount };
};

module.exports = {
  getPopularGames,
  getRecentReviews,
  canEditReview,
  createReview,
  getReviewsByGame,
  getReviewsByUser,
  getReviewById,
  getUserReviewsSummary,
  getAdminStats,
  updateReview,
  deleteReview,
  removeReviewImage,
  addReviewImage,
  getReviewImage,
  likeReview,
  unlikeReview,
  getReviewLikes
};

async function enrichWithGames(items, token) {
  const ids = [...new Set(items.map(item => item.igdb_id))];
  const games = new Map();

  for (let i = 0; i < ids.length; i += 5) {
    await Promise.all(ids.slice(i, i + 5).map(async igdbId => {
      games.set(igdbId, await gamesClient.getGame({ igdbId, token }));
    }));
  }
  return items.map(item => ({ ...item, game: games.get(item.igdb_id) }));
}

function discoveryPagination(query = {}) {
  const params = getPaginationParams({ ...query, limit: query.limit === "" ? 20 : query.limit ?? 20 });
  if (!Number.isSafeInteger(params.page) || !Number.isSafeInteger(params.offset)) {
    throw createError("page esta fuera del rango permitido", 400);
  }
  return params;
}

async function getPopularGames(query, { token } = {}) {
  const params = discoveryPagination(query);
  const { items, total } = await reviewsRepository.findPopularGames(params);
  return {
    games: await enrichWithGames(items, token),
    pagination: buildPaginationMeta({ ...params, total })
  };
}

async function getRecentReviews(query, sort, user, { token } = {}) {
  const params = discoveryPagination(query);
  const { items, total } = await reviewsRepository.findRecentReviews(params, sort, user?.authId || null);
  return {
    reviews: await enrichWithGames(items, token),
    pagination: buildPaginationMeta({ ...params, total })
  };
}
