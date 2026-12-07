(function configureGameTracker(root) {
  const configuredUrl = root.__GAMETRACKER_API_URL__;
  const isLocalBrowser = typeof root.location !== "undefined"
    && (!root.location.hostname || ["localhost", "127.0.0.1"].includes(root.location.hostname));
  const defaultUrl = isLocalBrowser ? "http://127.0.0.1:8080/api" : "/api";
  const apiUrl = (configuredUrl || defaultUrl).replace(/\/+$/, "");

  const config = Object.freeze({ API_URL: apiUrl });
  root.GameTrackerConfig = config;

  // Permite reutilizar el mismo archivo desde pruebas Node o clientes CommonJS.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = config;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
