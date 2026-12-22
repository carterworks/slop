import * as THREE from 'three';

export interface CarPose {
  /** Ground-contact reference point centred between the wheels. */
  position: THREE.Vector3;
  /** Yaw of the velocity; forward = (sin(yaw), 0, cos(yaw)). */
  heading: number;
  /** heading + drift angle (tail swings out in corners). */
  bodyYaw: number;
  /** + = nose up. */
  pitch: number;
  /** + = body tips toward the car's left (out of a right turn). */
  roll: number;
  /** -1..1, + = front wheels turned left. */
  steer: number;
  /** m/s. */
  speed: number;
  airborne: boolean;
  /** Metres, + = compressed. */
  suspension: number;
  /** 0..1, how sideways; drives dust and skid intensity. */
  slip: number;
  /** Accumulated wheel rotation, radians. */
  wheelSpin: number;
  /** True for exactly one update after touchdown. */
  justLanded: boolean;
  /** Vertical landing speed in m/s, non-zero only on the touchdown update. */
  impact: number;
}

export function createPose(): CarPose {
  return {
    position: new THREE.Vector3(),
    heading: 0,
    bodyYaw: 0,
    pitch: 0,
    roll: 0,
    steer: 0,
    speed: 0,
    airborne: false,
    suspension: 0,
    slip: 0,
    wheelSpin: 0,
    justLanded: false,
    impact: 0,
  };
}
