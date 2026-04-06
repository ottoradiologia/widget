import { useEffect, useRef, useState, useCallback } from "react";

const NUM_BARS = 7;
const FFT_SIZE = 256;

export function useAudioWaveform(active: boolean, deviceId?: string): number[] {
  const [bars, setBars] = useState<number[]>(() => new Array(NUM_BARS).fill(0));
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number>(0);

  const cleanup = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (contextRef.current && contextRef.current.state !== "closed") {
      contextRef.current.close().catch(() => {});
      contextRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    analyserRef.current = null;
    setBars(new Array(NUM_BARS).fill(0));
  }, []);

  useEffect(() => {
    if (!active) {
      cleanup();
      return;
    }

    let cancelled = false;

    async function start() {
      try {
        const audioConstraints: MediaTrackConstraints | boolean = deviceId
          ? { deviceId: { exact: deviceId } }
          : true;
        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const ctx = new AudioContext();
        contextRef.current = ctx;

        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = FFT_SIZE;
        source.connect(analyser);
        analyserRef.current = analyser;

        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        const binStep = Math.floor(analyser.frequencyBinCount / NUM_BARS);

        function tick() {
          if (cancelled) return;
          analyser.getByteFrequencyData(dataArray);

          const values: number[] = [];
          for (let i = 0; i < NUM_BARS; i++) {
            const start = i * binStep;
            let sum = 0;
            for (let j = start; j < start + binStep; j++) {
              sum += dataArray[j] ?? 0;
            }
            // Normalize to 0-1
            values.push(sum / (binStep * 255));
          }
          setBars(values);
          rafRef.current = requestAnimationFrame(tick);
        }

        tick();
      } catch (err) {
        console.warn("Audio waveform unavailable:", err);
      }
    }

    start();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [active, deviceId, cleanup]);

  return bars;
}
