const getFriendsBaseUrl = () => {
  return (process.env.FRIENDS_SERVICE_URL || "http://localhost:3006/api/friends").replace(/\/$/, "");
};

const getFriendAuthIds = async ({ authId, token }) => {
  const friendAuthIds = [];
  let page = 1;
  let hasNextPage = true;

  try {
    while (hasNextPage) {
      const response = await fetch(
        `${getFriendsBaseUrl()}?page=${page}&limit=50`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(Number(process.env.SERVICE_TIMEOUT_MS || 10000))
        }
      );

      if (!response.ok) {
        const error = new Error("No se pudo obtener la lista de amigos");
        error.status = response.status === 401 ? 401 : 502;
        throw error;
      }

      const body = await response.json();
      const friends = Array.isArray(body.data) ? body.data : [];
      friendAuthIds.push(...friends.map((friend) => friend.friend_auth_id));
      hasNextPage = body.pagination?.hasNextPage === true;
      page += 1;
    }
  } catch (error) {
    if (error.status) throw error;

    const unavailable = new Error("No se pudo obtener la lista de amigos");
    unavailable.status = 502;
    throw unavailable;
  }

  return friendAuthIds.filter((friendId) => friendId && friendId !== authId);
};

module.exports = { getFriendAuthIds };
