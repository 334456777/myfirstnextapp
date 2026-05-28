'use strict';

/**
 * Serialize a value as JSON that is safe to embed inside an inline <script>.
 *
 * Escaping `<`/`>`/`&` stops a `</script>` (or comparable) sequence inside the
 * data from breaking out of the tag; U+2028/U+2029 are invalid in JS string
 * literals and must be escaped too. The result stays valid JSON, so the browser
 * recovers the exact original value via JSON.parse().
 *
 * @param {unknown} value  a JSON-serializable value
 * @returns {string}
 */
function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

module.exports = { jsonForScript };
