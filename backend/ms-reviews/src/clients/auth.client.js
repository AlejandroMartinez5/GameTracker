const getAuthBaseUrl = () => {
  return (process.env.AUTH_SERVICE_URL || "http://localhost:3003/api/auth").replace(/\/$/, "");
};

const searchUsers = async ({ query, token }) => {
  try {
    const response = await fetch(
      `${getAuthBaseUrl()}/users/search?q=${encodeURIComponent(query)}&limit=50`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(Number(process.env.SERVICE_TIMEOUT_MS || 10000))
      }
    );

    if (!response.ok) {
      const error = new Error("No se pudo buscar el usuario");
      error.status = response.status === 401 ? 401 : 502;
      throw error;
    }

    const body = await response.json();
    return Array.isArray(body.data) ? body.data : [];
  } catch (error) {
    if (error.status) throw error;

    const unavailable = new Error("No se pudo buscar el usuario");
    unavailable.status = 502;
    throw unavailable;
  }
};

module.exports = { searchUsers };
