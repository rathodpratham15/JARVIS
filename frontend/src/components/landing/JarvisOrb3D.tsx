import React, { useRef, useMemo } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Sparkles, OrbitControls } from "@react-three/drei";
import * as THREE from "three";

type VoiceState = "idle" | "listening" | "thinking" | "speaking";

// Tuned for a white background: dark, matte-to-glossy graphite instead of glow.
const STATE_CONFIG: Record<VoiceState, {
  color: THREE.ColorRepresentation;
  cageColor: THREE.ColorRepresentation;
  rotSpeed: number;
  pulseAmp: number;
  sparkleColor: string;
}> = {
  idle:      { color: "#0a0a0a", cageColor: "#111111", rotSpeed: 0.003, pulseAmp: 0.02, sparkleColor: "#737373" },
  listening: { color: "#262626", cageColor: "#262626", rotSpeed: 0.012, pulseAmp: 0.06, sparkleColor: "#525252" },
  thinking:  { color: "#b45309", cageColor: "#78350f", rotSpeed: 0.008, pulseAmp: 0.05, sparkleColor: "#d97706" },
  speaking:  { color: "#047857", cageColor: "#064e3b", rotSpeed: 0.015, pulseAmp: 0.07, sparkleColor: "#10b981" },
};

const fresnelVert = /* glsl */`
varying vec3 vNormal;
varying vec3 vViewDir;
void main() {
  vNormal = normalize(normalMatrix * normal);
  vec4 worldPos = modelViewMatrix * vec4(position, 1.0);
  vViewDir = normalize(-worldPos.xyz);
  gl_Position = projectionMatrix * worldPos;
}`;

const fresnelFrag = /* glsl */`
uniform vec3 rimColor;
uniform float rimPower;
uniform float rimStrength;
varying vec3 vNormal;
varying vec3 vViewDir;
void main() {
  float rim = 1.0 - max(dot(vNormal, vViewDir), 0.0);
  rim = pow(rim, rimPower) * rimStrength;
  gl_FragColor = vec4(rimColor, rim * 0.9);
}`;

function OrbScene({ voiceState }: { voiceState: VoiceState }) {
  const outerRef = useRef<THREE.Mesh>(null!);
  const cage1Ref = useRef<THREE.Mesh>(null!);
  const cage2Ref = useRef<THREE.Mesh>(null!);
  const clock = useRef(0);
  const cfg = STATE_CONFIG[voiceState];

  const fresnelUniforms = useMemo(() => ({
    rimColor: { value: new THREE.Color(cfg.color) },
    rimPower:  { value: 2.8 },
    rimStrength: { value: 1.0 },
  }), []);

  const cageColor = useMemo(() => new THREE.Color(cfg.cageColor), [cfg.cageColor]);

  useFrame((_, delta) => {
    clock.current += delta;
    const pulse = 1 + Math.sin(clock.current * 3) * cfg.pulseAmp;
    if (outerRef.current) outerRef.current.scale.setScalar(pulse);
    if (cage1Ref.current) {
      cage1Ref.current.rotation.y += delta * cfg.rotSpeed * 55;
      cage1Ref.current.rotation.x += delta * cfg.rotSpeed * 25;
    }
    if (cage2Ref.current) {
      cage2Ref.current.rotation.y -= delta * cfg.rotSpeed * 40;
      cage2Ref.current.rotation.z += delta * cfg.rotSpeed * 15;
    }
    fresnelUniforms.rimColor.value.set(cfg.color);
    fresnelUniforms.rimStrength.value = 0.9 + Math.sin(clock.current * 2) * 0.25;
  });

  return (
    <>
      <ambientLight intensity={1.1} />
      <directionalLight position={[3, 4, 5]} intensity={2.2} color="#ffffff" />
      <directionalLight position={[-4, -2, 2]} intensity={0.6} color="#ffffff" />

      {/* Fresnel rim sphere */}
      <mesh ref={outerRef}>
        <sphereGeometry args={[1, 64, 64]} />
        <shaderMaterial
          vertexShader={fresnelVert}
          fragmentShader={fresnelFrag}
          uniforms={fresnelUniforms}
          transparent
          side={THREE.FrontSide}
          depthWrite={false}
        />
      </mesh>

      {/* Glossy core */}
      <mesh>
        <sphereGeometry args={[0.42, 48, 48]} />
        <meshStandardMaterial color={cfg.color} metalness={0.55} roughness={0.22} />
      </mesh>

      {/* Counter-rotating wireframe cages */}
      <mesh ref={cage1Ref} scale={1.4}>
        <icosahedronGeometry args={[1, 1]} />
        <meshBasicMaterial color={cageColor} wireframe transparent opacity={0.55} />
      </mesh>
      <mesh ref={cage2Ref} scale={1.7}>
        <icosahedronGeometry args={[1, 1]} />
        <meshBasicMaterial color={cageColor} wireframe transparent opacity={0.28} />
      </mesh>

      <Sparkles count={50} scale={4.5} size={2.2} speed={cfg.rotSpeed * 30} color={cfg.sparkleColor} opacity={0.55} />

      {/* Drag to rotate — damping makes it feel weighty */}
      <OrbitControls
        enableZoom={false}
        enablePan={false}
        enableDamping
        dampingFactor={0.08}
        rotateSpeed={0.6}
      />
    </>
  );
}

interface JarvisOrb3DProps {
  voiceState: VoiceState;
  size?: number;
}

export const JarvisOrb3D: React.FC<JarvisOrb3DProps> = ({ voiceState, size = 280 }) => (
  <div style={{ width: size, height: size }} className="select-none cursor-grab active:cursor-grabbing">
    <Canvas
      camera={{ position: [0, 0, 6.2], fov: 40 }}
      gl={{ antialias: true, alpha: true }}
      style={{ background: "transparent" }}
    >
      <OrbScene voiceState={voiceState} />
    </Canvas>
  </div>
);
