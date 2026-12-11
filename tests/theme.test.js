const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../lib/common.js"), "utf8");

function common(theme, bodyColor, htmlColor) {
  const document = {
    documentElement: { getAttribute: () => theme, backgroundColor: htmlColor },
    body: bodyColor === null ? null : { backgroundColor: bodyColor },
  };
  const window = {};
  vm.runInNewContext(source, { window, document, getComputedStyle: n => n });
  return window.SnowXCommon;
}

test("自动主题优先采用 X 的明确主题标记,包括 body 尚未加载的阶段", () => {
  assert.equal(common("light", "rgba(0, 0, 0, 0)", "rgb(0, 0, 0)").pageIsDark(), false);
  assert.equal(common("light", null, "rgba(0, 0, 0, 0)").pageIsDark(), false);
  assert.equal(common("dark", "rgb(255, 255, 255)", "rgb(255, 255, 255)").pageIsDark(), true);
  assert.equal(common("dim", null, "rgba(0, 0, 0, 0)").pageIsDark(), true);
});

test("旧版页面按不透明背景判断,透明背景不能误判成黑色", () => {
  assert.equal(common(null, "rgba(0, 0, 0, 0)", "rgb(255, 255, 255)").pageIsDark(), false);
  assert.equal(common(null, "rgb(21, 32, 43)", "rgb(255, 255, 255)").pageIsDark(), true);
  assert.equal(common(null, "rgb(0, 0, 0)", "rgb(255, 255, 255)").pageIsDark(), true);
  assert.equal(common(null, "rgb(255, 255, 255)", "rgb(0, 0, 0)").pageIsDark(), false);
  assert.equal(common(null, "rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)").pageIsDark(), null);
  assert.equal(common(null, "rgba(0, 0, 0, 0.5)", "rgb(255, 255, 255)").pageIsDark(), false);
});

test("手动选择的深浅色优先于自动判断", () => {
  assert.equal(common("light", null, "").themeIsDark({ theme: "dark" }), true);
  assert.equal(common("dark", null, "").themeIsDark({ theme: "light" }), false);
});
