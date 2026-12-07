import { initParticleEngine } from "./particleEngine";
import { initMicroMotion } from "./microMotion";

export function initFx(): () => void {
  const destroyParticles = initParticleEngine();
  const destroyMicro = initMicroMotion();
  return () => {
    destroyParticles();
    destroyMicro();
  };
}
