import { Innertube } from 'youtubei.js';
import { JSDOM } from 'jsdom';
import { BotGuardClient } from 'bgutils-js/botguard';
import { base64ToU8, buildURL, getHeaders, u8ToBase64 } from 'bgutils-js/utils';

type MintFn = (input: Uint8Array) => Promise<Uint8Array>;

interface PoTokenState {
  visitorData: string;
  sessionPoToken: string;
  mintFn: MintFn;
  expiresAt: number;
  createdAt: number;
}

const REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo';
let cachedState: PoTokenState | null = null;
let inflightInit: Promise<PoTokenState | null> | null = null;
let lastFailureAt = 0;

/**
 * Mints real BotGuard PoTokens + visitorData via bgutils-js + jsdom.
 * Handles cross-realm mintFn return values (`typeof === 'function'`) safely
 * when executing the BotGuard VM inside jsdom's isolated window realm.
 */
async function initPoTokenState(): Promise<PoTokenState | null> {
  // Back off for 60s after a hard failure so playback requests stay fast
  if (Date.now() - lastFailureAt < 60_000) return null;

  let dom: JSDOM | null = null;
  try {
    const ytBoot = await Innertube.create({ retrieve_player: false });
    const visitorData = ytBoot.session.context.client.visitorData || '';
    if (!visitorData) throw new Error('Missing visitorData from Innertube');

    const challengeRes = await ytBoot.getAttestationChallenge('ENGAGEMENT_TYPE_UNBOUND');
    const bgChallenge = challengeRes?.bg_challenge;
    const rawInterpreterUrl =
      bgChallenge?.interpreter_url?.private_do_not_access_or_else_trusted_resource_url_wrapped_value;
    if (!bgChallenge?.program || !bgChallenge?.global_name || !rawInterpreterUrl) {
      throw new Error('Incomplete BotGuard challenge response');
    }

    const interpreterUrl = rawInterpreterUrl.startsWith('//')
      ? `https:${rawInterpreterUrl}`
      : rawInterpreterUrl;

    const vmRes = await fetch(interpreterUrl, { signal: AbortSignal.timeout(8000) });
    if (!vmRes.ok) throw new Error(`BotGuard VM fetch HTTP ${vmRes.status}`);
    const vmScript = await vmRes.text();

    dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
      url: 'https://www.youtube.com/',
      pretendToBeVisual: true,
      runScripts: 'dangerously',
    });

    // Silence harmless jsdom canvas "not implemented" noise inside BotGuard probes
    const origGetContext = dom.window.HTMLCanvasElement?.prototype?.getContext;
    if (dom.window.HTMLCanvasElement?.prototype) {
      dom.window.HTMLCanvasElement.prototype.getContext = (() => null) as typeof origGetContext;
    }

    dom.window.eval(vmScript);

    const botguard = await BotGuardClient.create({
      globalName: bgChallenge.global_name,
      globalObject: dom.window,
      program: bgChallenge.program,
    });

    const webPoSignalOutput: Array<(token: Uint8Array) => Promise<MintFn>> = [];
    const botguardResponse = await botguard.snapshot({ webPoSignalOutput });
    if (!botguardResponse || typeof webPoSignalOutput[0] !== 'function') {
      throw new Error('BotGuard snapshot did not expose WebPo minter');
    }

    const itRes = await fetch(buildURL('GenerateIT', true), {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify([REQUEST_KEY, botguardResponse]),
      signal: AbortSignal.timeout(8000),
    });
    if (!itRes.ok) throw new Error(`GenerateIT HTTP ${itRes.status}`);
    const itData = (await itRes.json()) as [string, number?, number?];
    const integrityToken = itData?.[0];
    if (typeof integrityToken !== 'string' || !integrityToken) {
      throw new Error('Empty integrityToken from GenerateIT');
    }

    const rawMintFn = await webPoSignalOutput[0](base64ToU8(integrityToken));
    // Note: cross-realm vm functions fail `instanceof Function`, so check typeof
    if (typeof rawMintFn !== 'function') {
      throw new Error('BotGuard minter callback unavailable');
    }

    const encoder = new TextEncoder();
    const mintFn: MintFn = async (input: Uint8Array) => {
      const out = await rawMintFn(input);
      return new Uint8Array(out);
    };

    const sessionTokenBytes = await mintFn(encoder.encode(visitorData));
    const sessionPoToken = u8ToBase64(sessionTokenBytes, true);
    const ttlSecs = typeof itData[1] === 'number' && itData[1] > 120 ? itData[1] : 3600;
    const refreshMarginSecs = Math.min(300, Math.floor(ttlSecs * 0.1));

    const state: PoTokenState = {
      visitorData,
      sessionPoToken,
      mintFn,
      createdAt: Date.now(),
      expiresAt: Date.now() + (ttlSecs - refreshMarginSecs) * 1000,
    };

    cachedState = state;
    return state;
  } catch {
    lastFailureAt = Date.now();
    try {
      dom?.window?.close();
    } catch {
      // ignore
    }
    return null;
  }
}

export async function getPoTokenSession(): Promise<{
  visitorData: string;
  sessionPoToken: string;
  mintForVideo: (videoId: string) => Promise<string | null>;
} | null> {
  if (cachedState && cachedState.expiresAt > Date.now()) {
    const s = cachedState;
    return {
      visitorData: s.visitorData,
      sessionPoToken: s.sessionPoToken,
      mintForVideo: async (videoId: string) => {
        try {
          const bytes = await s.mintFn(new TextEncoder().encode(videoId));
          return u8ToBase64(bytes, true);
        } catch {
          return null;
        }
      },
    };
  }

  if (!inflightInit) {
    inflightInit = initPoTokenState().finally(() => {
      inflightInit = null;
    });
  }

  const state = await inflightInit;
  if (!state) return null;

  return {
    visitorData: state.visitorData,
    sessionPoToken: state.sessionPoToken,
    mintForVideo: async (videoId: string) => {
      try {
        const bytes = await state.mintFn(new TextEncoder().encode(videoId));
        return u8ToBase64(bytes, true);
      } catch {
        return null;
      }
    },
  };
}

export function isPoTokenCached(): boolean {
  return Boolean(cachedState && cachedState.expiresAt > Date.now());
}
