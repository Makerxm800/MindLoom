(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WAF = Object.assign(root.WAF || {}, api);
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Single source for the display name. A rename = change here + package.json
  // productName/artifact names + README/screenshots (mechanical pass).
  const APP_NAME = 'MindLoom';
  const APP_SLUG = 'mindloom';
  return { APP_NAME, APP_SLUG };
});
