import type { AudioFxPreset, AudioFxSettings } from '../types/pipestream';

export const DEFAULT_AUDIO_FX: AudioFxSettings = {
  preset: 'flat',
  gain: 1.0,
  compressor: false,
};

interface ConnectedGraph {
  source: MediaElementAudioSourceNode;
  bass: BiquadFilterNode;
  voice: BiquadFilterNode;
  treble: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  gain: GainNode;
}

/**
 * Shared Web Audio API Studio Engine supporting Clear Voice, Bass Boost,
 * Cinema Surround, Loudness Normalizer, and up to 200% Gain Booster.
 */
class AudioFxEngine {
  private ctx: AudioContext | null = null;
  private graphs = new WeakMap<HTMLMediaElement, ConnectedGraph>();
  private activeGraph: ConnectedGraph | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public attachElement(el: HTMLMediaElement | null, fx: AudioFxSettings): void {
    if (!el) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    let graph = this.graphs.get(el);
    if (!graph) {
      try {
        const source = ctx.createMediaElementSource(el);
        const bass = ctx.createBiquadFilter();
        bass.type = 'lowshelf';
        bass.frequency.value = 130;

        const voice = ctx.createBiquadFilter();
        voice.type = 'peaking';
        voice.frequency.value = 2100;
        voice.Q.value = 1.2;

        const treble = ctx.createBiquadFilter();
        treble.type = 'highshelf';
        treble.frequency.value = 6500;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -18;
        compressor.knee.value = 20;
        compressor.ratio.value = 4;
        compressor.attack.value = 0.005;
        compressor.release.value = 0.15;

        const gain = ctx.createGain();
        gain.gain.value = 1.0;

        source.connect(bass);
        bass.connect(voice);
        voice.connect(treble);
        treble.connect(compressor);
        compressor.connect(gain);
        gain.connect(ctx.destination);

        graph = { source, bass, voice, treble, compressor, gain };
        this.graphs.set(el, graph);
      } catch {
        // Element may already be attached or cross-origin restricted
        return;
      }
    }

    this.activeGraph = graph;
    this.applySettings(fx);
  }

  public applySettings(fx: AudioFxSettings): void {
    const graph = this.activeGraph;
    const ctx = this.ctx;
    if (!graph || !ctx) return;

    const now = ctx.currentTime;
    let bassDb = 0;
    let voiceDb = 0;
    let trebleDb = 0;

    switch (fx.preset as AudioFxPreset) {
      case 'voice':
        bassDb = -3;
        voiceDb = 6.5;
        trebleDb = 2.5;
        break;
      case 'bass':
        bassDb = 8.5;
        voiceDb = 0;
        trebleDb = 1.5;
        break;
      case 'cinema':
        bassDb = 4.5;
        voiceDb = 2.5;
        trebleDb = 4.5;
        break;
      case 'flat':
      default:
        bassDb = 0;
        voiceDb = 0;
        trebleDb = 0;
        break;
    }

    graph.bass.gain.setTargetAtTime(bassDb, now, 0.04);
    graph.voice.gain.setTargetAtTime(voiceDb, now, 0.04);
    graph.treble.gain.setTargetAtTime(trebleDb, now, 0.04);

    // Clamp gain safely between 0 and 2.0 (200% booster)
    const clampedGain = Math.max(0, Math.min(2.0, fx.gain));
    graph.gain.gain.setTargetAtTime(clampedGain, now, 0.03);

    // Enable tight compressor loudness normalizer whenever boost > 1.05 or toggled on
    const engageComp = fx.compressor || clampedGain > 1.05;
    graph.compressor.threshold.setTargetAtTime(engageComp ? -22 : 0, now, 0.04);
    graph.compressor.ratio.setTargetAtTime(engageComp ? 8 : 1, now, 0.04);
  }

  public resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }
}

export const audioFxEngine = new AudioFxEngine();
