process.env.NODE_ENV = "test";
const { describe, it, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { setupTestKeys, makeReview } = require("../helpers");
const { signToken } = setupTestKeys();
const repository = require("../../src/repositories/reviews.repository");
const gamesClient = require("../../src/clients/games.client");
const service = require("../../src/services/reviews.service");
const { pool } = require("../../src/config/db");
const app = require("../../src/app");

describe("discovery", () => {
  afterEach(() => mock.restoreAll());

  it("defaults to 20, advances offsets and preserves full game/review data", async () => {
    const items = [makeReview(), makeReview({ id: 2 })];
    const find = mock.method(repository, "findRecentReviews", async () => ({ items, total: 45 }));
    const game = { igdbId: 1942, name: "Game", genres: ["RPG"], summary: "Details" };
    const get = mock.method(gamesClient, "getGame", async () => game);
    const result = await service.getRecentReviews({ page: "2" }, "likes", { authId: "user" }, { token: "jwt" });
    assert.deepEqual(find.mock.calls[0].arguments, [{ page: 2, limit: 20, offset: 20 }, "likes", "user"]);
    assert.equal(get.mock.callCount(), 1);
    assert.deepEqual(get.mock.calls[0].arguments, [{ igdbId: 1942, token: "jwt" }]);
    assert.deepEqual(result.reviews, items.map(item => ({ ...item, game })));
    assert.equal(result.pagination.nextPage, 3);
    assert.equal(result.pagination.totalPages, 3);
  });

  it("returns popular game counts and an empty out-of-range page", async () => {
    const find = mock.method(repository, "findPopularGames", async () => ({ items: [], total: 21 }));
    const get = mock.method(gamesClient, "getGame", async () => {});
    const result = await service.getPopularGames({ page: "3" });
    assert.deepEqual(find.mock.calls[0].arguments[0], { page: 3, limit: 20, offset: 40 });
    assert.deepEqual(result.games, []);
    assert.equal(result.pagination.total, 21);
    assert.equal(result.pagination.hasNextPage, false);
    assert.equal(get.mock.callCount(), 0);
  });

  for (const path of ["games/popular", "recent/popular", "recent"]) {
    it(`${path} requires auth and rejects invalid pagination`, async () => {
      await request(app).get(`/api/reviews/${path}`).expect(401);
      for (const query of ["page=0", "page=abc", "limit=51", "limit=-1", "page=1.5"]) {
        await request(app).get(`/api/reviews/${path}?${query}`)
          .set("Authorization", `Bearer ${signToken()}`).expect(400);
      }
    });
    it(`${path} reaches the right listing and forwards auth`, async () => {
      const isGames = path === "games/popular";
      const find = mock.method(repository, isGames ? "findPopularGames" : "findRecentReviews",
        async () => ({ items: [{ igdb_id: 1942, reviews_count: 7 }], total: 1 }));
      const get = mock.method(gamesClient, "getGame", async () => ({ name: "Game" }));
      const token = signToken();
      const res = await request(app).get(`/api/reviews/${path}`)
        .set("Authorization", `Bearer ${token}`).expect(200);
      assert.equal(res.body.data.pagination.limit, 20);
      assert.equal(res.body.data[isGames ? "games" : "reviews"][0].game.name, "Game");
      assert.equal(get.mock.calls[0].arguments[0].token, token);
      if (!isGames) assert.equal(find.mock.calls[0].arguments[1], path.endsWith("popular") ? "likes" : "recent");
    });
  }

  it("uses a single snapshot for totals and items, filtering before ranking/pagination", async () => {
    const query = mock.method(pool, "query", async () => ({ rows: [{ total: 0, items: [] }] }));
    await repository.findRecentReviews({ limit: 20, offset: 20 }, "likes", "user");
    const [sql, params] = query.mock.calls[0].arguments;
    assert.match(sql, /created_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours'/);
    assert.match(sql, /created_at <= CURRENT_TIMESTAMP/);
    assert.match(sql, /ORDER BY likes_count DESC, created_at DESC, id DESC LIMIT/);
    assert.deepEqual(params, [20, 20, "user"]);
    await repository.findRecentReviews({ limit: 20, offset: 0 }, "recent");
    assert.match(query.mock.calls[1].arguments[0], /ORDER BY created_at DESC, id DESC LIMIT/);
    await repository.findPopularGames({ limit: 20, offset: 0 });
    assert.match(query.mock.calls[2].arguments[0], /ORDER BY reviews_count DESC, igdb_id ASC/);
  });

  it("returns null for a missing game and maps upstream failures to 502", async () => {
    mock.method(global, "fetch", async () => ({ status: 404 }));
    assert.equal(await gamesClient.getGame({ igdbId: 1, token: "jwt" }), null);
    mock.restoreAll();
    mock.method(global, "fetch", async () => { throw new Error("timeout"); });
    await assert.rejects(gamesClient.getGame({ igdbId: 1, token: "jwt" }), { status: 502 });
    mock.method(repository, "findPopularGames", async () => ({ items: [{ igdb_id: 1 }], total: 1 }));
    await request(app).get("/api/reviews/games/popular")
      .set("Authorization", `Bearer ${signToken()}`).expect(502);
  });
});
