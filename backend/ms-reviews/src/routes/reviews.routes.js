const express = require("express");
const reviewsController = require("../controllers/reviews.controller");
const commentsController = require("../controllers/comments.controller");
const {
  authenticateToken,
  optionalAuthenticateToken,
  requireVerifiedEmail,
  requireAdmin
} = require("../middlewares/auth.middleware");
const { uploadImage } = require("../middlewares/upload.middleware");

const router = express.Router();

router.get("/games/popular", authenticateToken, reviewsController.getPopularGames);
router.get("/recent/popular", authenticateToken, reviewsController.getRecentPopularReviews);
router.get("/recent", authenticateToken, reviewsController.getRecentReviews);

router.post(
  "/",
  authenticateToken,
  requireVerifiedEmail,
  uploadImage,
  reviewsController.createReview
);

router.get("/game/:igdbId", optionalAuthenticateToken, reviewsController.getReviewsByGame);
router.get("/user/:authId/summary", optionalAuthenticateToken, reviewsController.getUserReviewsSummary);
router.get("/user/:authId", optionalAuthenticateToken, reviewsController.getReviewsByUser);
router.get("/admin/stats", authenticateToken, requireAdmin, reviewsController.getAdminStats);

router.get("/:reviewId/comments", optionalAuthenticateToken, commentsController.getCommentsByReview);
router.post(
  "/:reviewId/comments",
  authenticateToken,
  requireVerifiedEmail,
  uploadImage,
  commentsController.createComment
);

router.get("/:reviewId/likes", optionalAuthenticateToken, reviewsController.getReviewLikes);
router.post("/:reviewId/like", authenticateToken, reviewsController.likeReview);
router.delete("/:reviewId/like", authenticateToken, reviewsController.unlikeReview);

router.delete("/:reviewId/image", authenticateToken, reviewsController.removeReviewImage);
router.post("/:reviewId/image", authenticateToken, uploadImage, reviewsController.addReviewImage);
router.get("/:reviewId/image", reviewsController.getReviewImage);

router.get("/:reviewId", optionalAuthenticateToken, reviewsController.getReviewById);
router.put("/:reviewId", authenticateToken, uploadImage, reviewsController.updateReview);
router.delete("/:reviewId", authenticateToken, reviewsController.deleteReview);

module.exports = router;
