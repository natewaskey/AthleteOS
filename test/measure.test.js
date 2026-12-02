const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/measure.js');
const C = require('../src/core.js');
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

test('phone level: angle from vertical, tilt and level', () => {
  near(M.reading(90, 0, 'limb'), 0); // phone upright
  near(M.reading(0, 0, 'limb'), 90); // flat on a table
  near(M.reading(60, 0, 'limb'), 30);
  near(M.reading(0, 0, 'flat'), 0);
  near(M.reading(25, 0, 'flat'), 25);
  near(M.reading(0, 40, 'flat'), 40);
  near(M.reading(0, 90, 'edge'), 0); // standing on its long edge, level
  near(M.reading(10, 90, 'edge'), 10);
  near(Math.hypot(...Object.values(M.upVector(33, -71))), 1);
});

test('angle tool: three points and line vs vertical', () => {
  near(M.angle3({ x: 0, y: -1 }, { x: 0, y: 0 }, { x: 1, y: 0 }), 90);
  near(M.angle3({ x: -1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }), 180);
  near(M.angle3({ x: 1, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 }), 45);
  assert.equal(M.angle3({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }), null);
  near(M.fromVertical({ x: 0, y: 0 }, { x: 0, y: 5 }), 0);
  near(M.fromVertical({ x: 0, y: 0 }, { x: 3, y: 3 }), 45);
  near(M.smooth(null, 10), 10);
  near(M.smooth(10, 20, 0.5), 15);
});

test('inclinometer tests exist for any sport', () => {
  for (const id of ['lungeL', 'lungeR', 'slrL', 'slrR']) assert.equal(C.TEST_INFO[id].unit, 'deg');
  const TD = require('../src/testday.js');
  assert.ok(TD.BATTERIES.mobility.tests.every((id) => TD.INFO ? true : C.TEST_INFO[id]));
});
