const getGamesBaseUrl = () => {
  return (process.env.GAMES_SERVICE_URL || "http://localhost:3009/api/games").replace(/\/$/, "");
};

const assertGameExists = async ({ igdbId, token }) => {
  let response;

  try {
    response = await fetch(`${getGamesBaseUrl()}/${encodeURIComponent(igdbId)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(Number(process.env.SERVICE_TIMEOUT_MS || 10000))
    });
  } catch (error) {
    const unavailable = new Error("No se pudo verificar el videojuego en este momento");
    unavailable.status = 502;
    throw unavailable;
  }

  if (response.status === 404) {
    const notFound = new Error("Videojuego no encontrado");
    notFound.status = 404;
    throw notFound;
  }

  if (!response.ok) {
    const failed = new Error("No se pudo verificar el videojuego en este momento");
    failed.status = 502;
    throw failed;
  }
};

module.exports = {
  getGame,
  assertGameExists
};

async function getGame({ igdbId, token }) {
  try {
    const response = await fetch(`${getGamesBaseUrl()}/${encodeURIComponent(igdbId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(Number(process.env.SERVICE_TIMEOUT_MS || 10000))
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Games service failed");
    return await response.json();
  } catch (error) {
    throw Object.assign(new Error("No se pudo obtener la informacion del videojuego"), { status: 502 });
  }
}
