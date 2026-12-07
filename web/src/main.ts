import "./polyfills";
import { initPmAmmScene } from "./scene/pmammScene";
import { initCardTilt } from "./scene/cardTilt";
import { initFx } from "./fx";
import "./app";

// Boot 3D WebGL2 bathymetric manifold, CSS 3D card tilt, and Canvas2D particle/motion FX non-blockingly.
requestAnimationFrame(() => {
  initPmAmmScene();
  initCardTilt();
  initFx();
});
