// How a generated build starts and which suites it runs.
export default {
  start: "node index.js",
  "test:unit": "mocha --recursive test/unit",
  "test:base-unit": "mocha --recursive base_test/unit",
  "test:base-integration":
    "mocha --recursive base_test/integration --timeout 40000",
  "test:integration": "mocha --recursive test/integration --timeout 40000",
};
