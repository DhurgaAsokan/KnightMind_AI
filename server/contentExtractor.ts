import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { extractText } from 'unpdf';
import { YoutubeTranscript } from 'youtube-transcript';
import { Chess } from 'chess.js';
import { TtlCache, hashKey } from './analysisCache.ts';

export type TranscriptStatus =
  | 'available'
  | 'gemini_video'
  | 'manual'
  | 'disabled'
  | 'unavailable'
  | 'blocked'
  | 'timeout'
  | 'empty';

export interface TranscriptSection {
  sectionIndex: number;
  startSec: number;
  timestamp: string;
  originalText: string;
  detectedMoves: string[];
}

export interface ExtractedSourceContent {
  sourceType: 'youtube' | 'web' | 'pdf' | 'text';
  videoId?: string;
  title: string;
  authorName?: string;
  sourceUrl: string;
  transcriptStatus: TranscriptStatus;
  extractedText: string;
  sections: TranscriptSection[];
  timestamps: string[];
  hasTranscript: boolean;
  detectedMoves: string[];
  cacheKey: string;
}

export class TranscriptExtractionError extends Error {
  status: Exclude<TranscriptStatus, 'available' | 'gemini_video' | 'manual'>;
  httpStatus: number;
  videoId: string;
  title: string;
  authorName?: string;
  sourceUrl: string;
  canPasteManual: boolean;

  constructor(params: {
    message: string;
    status: Exclude<TranscriptStatus, 'available' | 'gemini_video' | 'manual'>;
    httpStatus?: number;
    videoId: string;
    title?: string;
    authorName?: string;
    sourceUrl: string;
    canPasteManual?: boolean;
  }) {
    super(params.message);
    this.name = 'TranscriptExtractionError';
    this.status = params.status;
    this.httpStatus = params.httpStatus ?? (params.status === 'unavailable' ? 404 : 422);
    this.videoId = params.videoId;
    this.title = params.title ?? '';
    this.authorName = params.authorName;
    this.sourceUrl = params.sourceUrl;
    this.canPasteManual = params.canPasteManual ?? params.status !== 'unavailable';
  }
}

const youtubeSourceCache = new TtlCache<ExtractedSourceContent>(150, 60 * 60 * 1000);

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function extractYoutubeVideoId(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid YouTube URL.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS YouTube links are supported.');
  }

  const allowedHosts = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'youtu.be',
    'music.youtube.com',
  ]);
  const host = parsed.hostname.toLowerCase();
  if (!allowedHosts.has(host)) {
    throw new Error('Please enter a link from youtube.com or youtu.be.');
  }

  let videoId = '';
  if (host === 'youtu.be') {
    videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
  } else if (parsed.pathname.startsWith('/shorts/')) {
    videoId = parsed.pathname.replace('/shorts/', '').split('/')[0] ?? '';
  } else if (parsed.pathname.startsWith('/live/')) {
    videoId = parsed.pathname.replace('/live/', '').split('/')[0] ?? '';
  } else if (parsed.pathname.startsWith('/embed/')) {
    videoId = parsed.pathname.replace('/embed/', '').split('/')[0] ?? '';
  } else {
    videoId = parsed.searchParams.get('v') ?? '';
  }

  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    throw new Error('Could not find a valid 11-character YouTube video ID in that URL.');
  }

  return videoId;
}

function formatSecondsTimestamp(msOrSeconds: number, isMilliseconds = false): string {
  const totalSec = isMilliseconds ? Math.floor(msOrSeconds / 1000) : Math.floor(msOrSeconds);
  const safeSec = Math.max(0, totalSec);
  const hours = Math.floor(safeSec / 3600);
  const mins = Math.floor((safeSec % 3600) / 60);
  const secs = safeSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function cleanCaptionText(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[(Music|Applause|Laughter|Cheering|Silence|Sound)\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectChessMovesInText(text: string): string[] {
  if (!text) return [];
  try {
    // Require "1." to be followed by a plausible SAN move so prose lists are skipped
    const pgnCandidate = text.match(
      /1\.\s*(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8])(?:=[QRBN])?[+#]?[\s\S]{0,8000}/,
    )?.[0];
    if (pgnCandidate) {
      const loader = new Chess();
      loader.loadPgn(pgnCandidate);
      const history = loader.history();
      if (history.length >= 2) {
        return history.slice(0, 40);
      }
    }
  } catch {
    // Fallback to sequential token validation from starting board
  }

  const tokens = text.match(/\b([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|O-O-O|O-O)\b/g);
  if (!tokens || tokens.length === 0) return [];

  const board = new Chess();
  const validSeq: string[] = [];
  for (const tok of tokens) {
    try {
      const m = board.move(tok);
      if (m) {
        validSeq.push(m.san);
        if (validSeq.length >= 40) break;
      }
    } catch {
      // Ignore non-sequential square mentions in prose
    }
  }
  return validSeq.length >= 2 ? validSeq : [];
}

function detectExplicitMoveTokens(text: string): string[] {
  if (!text) return [];
  const matches =
    text.match(/\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?)\b/g) ??
    [];
  return Array.from(new Set(matches)).slice(0, 12);
}

interface RawCaptionItem {
  startSec: number;
  text: string;
}

function buildChronologicalSections(
  items: RawCaptionItem[],
  maxSectionChars = 950,
): TranscriptSection[] {
  if (items.length === 0) return [];
  const sections: TranscriptSection[] = [];
  let bucketStart = items[0].startSec;
  let bucketWords: string[] = [];
  let lastSnippet = '';

  const flush = () => {
    const joined = bucketWords.join(' ').replace(/\s+/g, ' ').trim();
    if (!joined) return;
    const moves = Array.from(
      new Set([...detectChessMovesInText(joined), ...detectExplicitMoveTokens(joined)]),
    ).slice(0, 12);
    sections.push({
      sectionIndex: sections.length,
      startSec: bucketStart,
      timestamp: formatSecondsTimestamp(bucketStart, false),
      originalText: joined,
      detectedMoves: moves,
    });
    bucketWords = [];
  };

  for (const entry of items) {
    const cleaned = cleanCaptionText(entry.text);
    if (!cleaned || cleaned.toLowerCase() === lastSnippet.toLowerCase()) continue;
    lastSnippet = cleaned;
    if (bucketWords.length === 0) {
      bucketStart = entry.startSec;
    }
    bucketWords.push(cleaned);

    const currentLen = bucketWords.join(' ').length;
    if (currentLen >= maxSectionChars && /[.!?]$/.test(cleaned)) {
      flush();
    } else if (currentLen >= maxSectionChars + 260) {
      flush();
    }
  }
  flush();

  return sections;
}

function buildSectionsFromPlainText(rawText: string, maxSectionChars = 950): TranscriptSection[] {
  const cleaned = rawText.replace(/\r/g, '').trim();
  if (!cleaned) return [];

  // Support SRT/VTT subtitle files directly (strip WEBVTT header, cue numbers, and arrow end-times)
  if (/^WEBVTT\b/i.test(cleaned) || /\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}/.test(cleaned)) {
    const rawLines = cleaned.split('\n').map((l) => l.trim());
    const srtItems: RawCaptionItem[] = [];
    let pendingSec: number | null = null;
    const rangeRegex = /^(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.]\d{3}\s*-->/;
    for (const line of rawLines) {
      if (!line || /^WEBVTT\b/i.test(line) || /^\d+$/.test(line)) continue;
      const m = line.match(rangeRegex);
      if (m) {
        const hrs = m[1] ? Number.parseInt(m[1], 10) : 0;
        const mins = Number.parseInt(m[2], 10);
        const secs = Number.parseInt(m[3], 10);
        pendingSec = hrs * 3600 + mins * 60 + secs;
      } else if (pendingSec !== null) {
        srtItems.push({ startSec: pendingSec, text: line });
      }
    }
    if (srtItems.length > 0) {
      return buildChronologicalSections(srtItems, Math.min(maxSectionChars, 650));
    }
  }

  const lines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);
  const timestampedLineRegex = /^\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s*[-–:]?\s*(.+)$/;
  const parsedItems: RawCaptionItem[] = [];
  let hasTimestamps = false;

  for (const line of lines) {
    const match = line.match(timestampedLineRegex);
    if (match) {
      hasTimestamps = true;
      const first = Number.parseInt(match[1], 10);
      const second = Number.parseInt(match[2], 10);
      const third = match[3] ? Number.parseInt(match[3], 10) : null;
      const startSec = third !== null ? first * 3600 + second * 60 + third : first * 60 + second;
      parsedItems.push({ startSec, text: match[4] });
    } else if (parsedItems.length > 0 && hasTimestamps) {
      parsedItems[parsedItems.length - 1].text += ` ${line}`;
    } else {
      parsedItems.push({ startSec: 0, text: line });
    }
  }

  if (hasTimestamps && parsedItems.length > 0) {
    // Keep concise timestamped lines distinct so each topic/game becomes its own lesson step
    const effectiveMax =
      cleaned.length <= 2400 && parsedItems.length >= 2 && parsedItems.length <= 12
        ? 60
        : maxSectionChars;
    return buildChronologicalSections(parsedItems, effectiveMax);
  }

  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const units =
    paragraphs.length > 1
      ? paragraphs
      : cleaned.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

  const sections: TranscriptSection[] = [];
  let bucket = '';
  const flush = () => {
    const text = bucket.trim();
    if (!text) return;
    sections.push({
      sectionIndex: sections.length,
      startSec: 0,
      timestamp: '',
      originalText: text,
      detectedMoves: Array.from(
        new Set([...detectChessMovesInText(text), ...detectExplicitMoveTokens(text)]),
      ).slice(0, 12),
    });
    bucket = '';
  };

  for (const unit of units) {
    if ((bucket ? `${bucket} ${unit}` : unit).length > maxSectionChars && bucket) {
      flush();
    }
    if (unit.length > maxSectionChars + 300) {
      for (let i = 0; i < unit.length; i += maxSectionChars) {
        bucket = unit.slice(i, i + maxSectionChars);
        flush();
      }
    } else {
      bucket = bucket ? `${bucket} ${unit}` : unit;
    }
  }
  flush();

  return sections;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 7000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOembedMetadata(
  canonicalUrl: string,
): Promise<{ title: string; authorName: string; status: number }> {
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
    const resp = await fetchWithTimeout(
      oembedUrl,
      { headers: { 'User-Agent': BROWSER_USER_AGENT } },
      5000,
    );
    if (!resp.ok) return { title: '', authorName: '', status: resp.status };
    const data = (await resp.json()) as { title?: string; author_name?: string };
    return {
      title: data.title?.trim() || '',
      authorName: data.author_name?.trim() || '',
      status: resp.status,
    };
  } catch {
    return { title: '', authorName: '', status: 0 };
  }
}

function parseCaptionJson3(body: string): RawCaptionItem[] {
  const parsed = JSON.parse(body) as {
    events?: Array<{ tStartMs?: number; segs?: Array<{ utf8?: string }> }>;
  };
  const items: RawCaptionItem[] = [];
  for (const ev of parsed.events ?? []) {
    if (!ev.segs || ev.segs.length === 0) continue;
    const text = cleanCaptionText(ev.segs.map((s) => s.utf8 ?? '').join(''));
    if (!text) continue;
    items.push({
      startSec: Math.max(0, Math.floor((ev.tStartMs ?? 0) / 1000)),
      text,
    });
  }
  return items;
}

function parseCaptionXml(body: string): RawCaptionItem[] {
  const items: RawCaptionItem[] = [];
  const regex = /<text\b[^>]*start="([^"]+)"[^>]*>([\s\S]*?)<\/text>/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(body)) !== null) {
    const startSec = Math.max(0, Math.floor(Number.parseFloat(match[1]) || 0));
    const text = cleanCaptionText(match[2]);
    if (text) {
      items.push({ startSec, text });
    }
  }
  return items;
}

interface CaptionTrack {
  baseUrl: string;
  languageCode?: string;
  kind?: string;
}

function pickBestCaptionTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  if (!tracks || tracks.length === 0) return null;
  const englishManual = tracks.find(
    (t) => t.languageCode?.startsWith('en') && t.kind !== 'asr' && t.baseUrl,
  );
  if (englishManual) return englishManual;
  const englishAuto = tracks.find((t) => t.languageCode?.startsWith('en') && t.baseUrl);
  if (englishAuto) return englishAuto;
  const anyManual = tracks.find((t) => t.kind !== 'asr' && t.baseUrl);
  if (anyManual) return anyManual;
  return tracks.find((t) => Boolean(t.baseUrl)) ?? null;
}

async function fetchCaptionTrackItems(track: CaptionTrack): Promise<RawCaptionItem[]> {
  const separator = track.baseUrl.includes('?') ? '&' : '?';
  const jsonUrl = track.baseUrl.includes('fmt=')
    ? track.baseUrl
    : `${track.baseUrl}${separator}fmt=json3`;

  const resp = await fetchWithTimeout(
    jsonUrl,
    { headers: { 'User-Agent': BROWSER_USER_AGENT, 'Accept-Language': 'en-US,en;q=0.9' } },
    7000,
  );
  if (!resp.ok) return [];
  const body = await resp.text();
  if (!body.trim()) return [];
  if (body.trim().startsWith('{')) {
    return parseCaptionJson3(body);
  }
  return parseCaptionXml(body);
}

function extractBalancedJsonObject(source: string, marker: string): string | null {
  const markerIdx = source.indexOf(marker);
  if (markerIdx === -1) return null;
  const startBrace = source.indexOf('{', markerIdx);
  if (startBrace === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startBrace; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(startBrace, i + 1);
      }
    }
  }
  return null;
}

async function tryYoutubeTranscriptLib(videoId: string): Promise<{
  items: RawCaptionItem[];
  failureStatus?: Exclude<TranscriptStatus, 'available' | 'manual'>;
  failureMessage?: string;
}> {
  const attempt = async (lang?: string): Promise<RawCaptionItem[]> => {
    const config = lang ? { lang } : undefined;
    const result = await Promise.race([
      YoutubeTranscript.fetchTranscript(videoId, config),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('TRANSCRIPT_TIMEOUT')), 7000),
      ),
    ]);
    return result
      .map((item) => ({
        startSec: Math.max(0, Math.floor(item.offset > 10000 ? item.offset / 1000 : item.offset)),
        text: cleanCaptionText(item.text),
      }))
      .filter((item) => item.text.length > 0);
  };

  try {
    const items = await attempt('en');
    if (items.length > 0) return { items };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'TRANSCRIPT_TIMEOUT') {
      return { items: [], failureStatus: 'timeout', failureMessage: 'Transcript extraction timed out.' };
    }
    if (/unavailable/i.test(msg)) {
      return { items: [], failureStatus: 'unavailable', failureMessage: msg };
    }
    // Retry without lang constraint if English track isn't explicitly tagged
    if (!/disabled/i.test(msg)) {
      try {
        const items = await attempt();
        if (items.length > 0) return { items };
      } catch (retryErr) {
        const rMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
        if (rMsg === 'TRANSCRIPT_TIMEOUT') {
          return {
            items: [],
            failureStatus: 'timeout',
            failureMessage: 'Transcript extraction timed out.',
          };
        }
        return { items: [], failureStatus: 'disabled', failureMessage: rMsg };
      }
    }
    return { items: [], failureStatus: 'disabled', failureMessage: msg };
  }

  return { items: [], failureStatus: 'empty' };
}

async function tryWatchPageCaptions(videoId: string): Promise<{
  items: RawCaptionItem[];
  title?: string;
  failureStatus?: Exclude<TranscriptStatus, 'available' | 'manual'>;
  failureMessage?: string;
}> {
  try {
    const resp = await fetchWithTimeout(
      `https://www.youtube.com/watch?v=${videoId}&hl=en`,
      {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          'Accept-Language': 'en-US,en;q=0.9',
          Cookie: 'CONSENT=YES+cb.20240101-01-p0.en+FX+111',
        },
      },
      7500,
    );
    if (!resp.ok) {
      return { items: [], failureStatus: 'unavailable', failureMessage: `HTTP ${resp.status}` };
    }
    const html = await resp.text();
    const playerJson = extractBalancedJsonObject(html, 'ytInitialPlayerResponse =');
    if (!playerJson) {
      if (html.includes('LOGIN_REQUIRED') || html.includes('Sign in to confirm')) {
        return {
          items: [],
          failureStatus: 'blocked',
          failureMessage: 'YouTube requested sign-in verification from the server IP.',
        };
      }
      return { items: [], failureStatus: 'disabled' };
    }

    const player = JSON.parse(playerJson) as {
      playabilityStatus?: { status?: string; reason?: string };
      videoDetails?: { title?: string };
      captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] } };
    };

    const status = player.playabilityStatus?.status;
    const reason = player.playabilityStatus?.reason || '';
    const title = player.videoDetails?.title?.trim();

    if (status === 'LOGIN_REQUIRED' || /not a bot|sign in to confirm/i.test(reason)) {
      return {
        items: [],
        title,
        failureStatus: 'blocked',
        failureMessage: reason || 'YouTube requested bot verification from the server IP.',
      };
    }
    if (status === 'ERROR' || status === 'UNPLAYABLE') {
      return {
        items: [],
        title,
        failureStatus: 'unavailable',
        failureMessage: reason || 'This YouTube video is private or unavailable.',
      };
    }

    const tracks = player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
    const chosen = pickBestCaptionTrack(tracks);
    if (!chosen) {
      return { items: [], title, failureStatus: 'disabled' };
    }
    const items = await fetchCaptionTrackItems(chosen);
    return items.length > 0 ? { items, title } : { items: [], title, failureStatus: 'empty' };
  } catch (err) {
    const isAbort = (err as Error)?.name === 'AbortError';
    return {
      items: [],
      failureStatus: isAbort ? 'timeout' : 'disabled',
      failureMessage: err instanceof Error ? err.message : String(err),
    };
  }
}

async function tryInnertubeCaptions(videoId: string): Promise<{
  items: RawCaptionItem[];
  title?: string;
  failureStatus?: Exclude<TranscriptStatus, 'available' | 'manual'>;
  failureMessage?: string;
}> {
  try {
    const resp = await fetchWithTimeout(
      'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'ANDROID',
              clientVersion: '20.10.38',
              hl: 'en',
              gl: 'US',
            },
          },
          videoId,
        }),
      },
      7000,
    );
    if (!resp.ok) return { items: [], failureStatus: 'disabled' };
    const player = (await resp.json()) as {
      playabilityStatus?: { status?: string; reason?: string };
      videoDetails?: { title?: string };
      captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] } };
    };
    const status = player.playabilityStatus?.status;
    const reason = player.playabilityStatus?.reason || '';
    const title = player.videoDetails?.title?.trim();

    if (status === 'LOGIN_REQUIRED' || /not a bot|sign in to confirm/i.test(reason)) {
      return {
        items: [],
        title,
        failureStatus: 'blocked',
        failureMessage: reason || 'YouTube requested bot verification from the server IP.',
      };
    }
    if (status === 'ERROR' || status === 'UNPLAYABLE') {
      return {
        items: [],
        title,
        failureStatus: 'unavailable',
        failureMessage: reason || 'This YouTube video is private or unavailable.',
      };
    }

    const tracks = player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
    const chosen = pickBestCaptionTrack(tracks);
    if (!chosen) {
      return { items: [], title, failureStatus: 'disabled' };
    }
    const items = await fetchCaptionTrackItems(chosen);
    return items.length > 0 ? { items, title } : { items: [], title, failureStatus: 'empty' };
  } catch (err) {
    const isAbort = (err as Error)?.name === 'AbortError';
    return {
      items: [],
      failureStatus: isAbort ? 'timeout' : 'disabled',
      failureMessage: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function extractYoutubeContent(
  rawUrl: string,
  options?: { manualTranscript?: string; titleOverride?: string; bypassCache?: boolean },
): Promise<ExtractedSourceContent> {
  const videoId = extractYoutubeVideoId(rawUrl);
  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;

  const manualText = options?.manualTranscript?.trim();
  if (manualText) {
    if (manualText.length < 20) {
      throw new Error('Please paste at least 20 characters of the video transcript.');
    }
    const meta = await fetchOembedMetadata(canonicalUrl);
    const title = options?.titleOverride?.trim() || meta.title || `YouTube Chess Video (${videoId})`;
    const sections = buildSectionsFromPlainText(manualText);
    const fullText = sections
      .map((s) => (s.timestamp ? `[${s.timestamp}] ${s.originalText}` : s.originalText))
      .join('\n\n');
    const timestamps = sections
      .filter((s) => s.timestamp)
      .slice(0, 20)
      .map((s) => `[${s.timestamp}] ${s.originalText.slice(0, 100)}`);
    const detectedMoves = detectChessMovesInText(`${title}\n${manualText}`);

    return {
      sourceType: 'youtube',
      videoId,
      title: title.slice(0, 160),
      authorName: meta.authorName || undefined,
      sourceUrl: canonicalUrl,
      transcriptStatus: 'manual',
      extractedText: fullText,
      sections,
      timestamps,
      hasTranscript: true,
      detectedMoves,
      cacheKey: `yt-manual:${videoId}:${hashKey(manualText)}`,
    };
  }

  const cacheKey = `yt:${videoId}`;
  if (!options?.bypassCache) {
    const cached = youtubeSourceCache.get(cacheKey);
    if (cached && cached.hasTranscript) {
      return cached;
    }
  }

  const [meta, libResult, watchResult, innertubeResult] = await Promise.all([
    fetchOembedMetadata(canonicalUrl),
    tryYoutubeTranscriptLib(videoId),
    tryWatchPageCaptions(videoId),
    tryInnertubeCaptions(videoId),
  ]);

  const title = meta.title || watchResult.title || innertubeResult.title || `YouTube Chess Video (${videoId})`;
  const authorName = meta.authorName || undefined;

  const captionItems =
    watchResult.items.length > 0
      ? watchResult.items
      : innertubeResult.items.length > 0
        ? innertubeResult.items
        : libResult.items;

  if (captionItems.length === 0) {
    const statuses = [watchResult.failureStatus, innertubeResult.failureStatus, libResult.failureStatus];
    if (
      meta.status === 404 ||
      watchResult.failureStatus === 'unavailable' ||
      innertubeResult.failureStatus === 'unavailable'
    ) {
      throw new TranscriptExtractionError({
        status: 'unavailable',
        httpStatus: 404,
        videoId,
        title,
        authorName,
        sourceUrl: canonicalUrl,
        canPasteManual: false,
        message: 'This YouTube video appears to be private, deleted, or unavailable.',
      });
    }
    if (statuses.includes('blocked')) {
      throw new TranscriptExtractionError({
        status: 'blocked',
        httpStatus: 422,
        videoId,
        title,
        authorName,
        sourceUrl: canonicalUrl,
        canPasteManual: true,
        message: `YouTube blocked automated caption retrieval for "${title}" from this server network (bot verification required). Paste the video transcript below to generate an accurate lesson grounded in the actual video.`,
      });
    }
    if (statuses.every((s) => s === 'timeout')) {
      throw new TranscriptExtractionError({
        status: 'timeout',
        httpStatus: 504,
        videoId,
        title,
        authorName,
        sourceUrl: canonicalUrl,
        canPasteManual: true,
        message: `Timed out while retrieving captions for "${title}". Try again or paste the transcript manually below.`,
      });
    }
    if (statuses.includes('empty')) {
      throw new TranscriptExtractionError({
        status: 'empty',
        httpStatus: 422,
        videoId,
        title,
        authorName,
        sourceUrl: canonicalUrl,
        canPasteManual: true,
        message: `Captions were found for "${title}", but the transcript was empty. Paste the transcript manually below to analyze it.`,
      });
    }
    throw new TranscriptExtractionError({
      status: 'disabled',
      httpStatus: 422,
      videoId,
      title,
      authorName,
      sourceUrl: canonicalUrl,
      canPasteManual: true,
      message: `No accessible captions or transcript could be retrieved for "${title}". Paste the video transcript manually below so KnightMind AI can analyze the actual video content.`,
    });
  }

  const sections = buildChronologicalSections(captionItems);
  if (sections.length === 0) {
    throw new TranscriptExtractionError({
      status: 'empty',
      httpStatus: 422,
      videoId,
      title,
      authorName,
      sourceUrl: canonicalUrl,
      canPasteManual: true,
      message: `The retrieved transcript for "${title}" contained no usable text. Paste the transcript manually below to analyze it.`,
    });
  }

  const fullTranscriptText = sections
    .map((s) => `[${s.timestamp}] ${s.originalText}`)
    .join('\n\n');
  const timestamps = sections
    .slice(0, 20)
    .map((s) => `[${s.timestamp}] ${s.originalText.slice(0, 100)}`);
  const detectedMoves = detectChessMovesInText(`${title}\n${fullTranscriptText}`);

  const extracted: ExtractedSourceContent = {
    sourceType: 'youtube',
    videoId,
    title: title.slice(0, 160),
    authorName,
    sourceUrl: canonicalUrl,
    transcriptStatus: 'available',
    extractedText: fullTranscriptText,
    sections,
    timestamps,
    hasTranscript: true,
    detectedMoves,
    cacheKey,
  };

  youtubeSourceCache.set(cacheKey, extracted);
  return extracted;
}

const pdfSourceCache = new TtlCache<ExtractedSourceContent>(60, 60 * 60 * 1000);

export function getCachedPdfSource(cacheKey: string): ExtractedSourceContent | undefined {
  return pdfSourceCache.get(cacheKey);
}

export async function extractPdfContent(params: {
  fileName: string;
  base64Data: string;
}): Promise<ExtractedSourceContent> {
  const trimmedData = params.base64Data.trim();
  const dataUrlMatch = trimmedData.match(/^data:([^;,]+);base64,/i);
  if (dataUrlMatch && dataUrlMatch[1].toLowerCase() !== 'application/pdf') {
    throw new Error('Invalid file type. Only PDF documents (application/pdf) are accepted.');
  }
  const cleanBase64 = trimmedData.replace(/^data:application\/pdf;base64,/i, '').replace(/\s+/g, '');
  if (!cleanBase64) {
    throw new Error('Uploaded PDF file is empty.');
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.byteLength === 0) {
    throw new Error('Uploaded PDF file is empty.');
  }
  if (buffer.byteLength > 10 * 1024 * 1024) {
    throw new Error('PDF file exceeds the 10 MB size limit.');
  }

  if (buffer.subarray(0, 5).toString('utf8') !== '%PDF-') {
    throw new Error('Invalid file format. Please upload a valid PDF document.');
  }

  // Cryptographic SHA-256 hash over the complete PDF content prevents cache collisions
  const contentHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const cacheKey = `pdf:${contentHash}`;
  const cached = pdfSourceCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const result = await extractText(new Uint8Array(buffer), { mergePages: true });
  const raw = Array.isArray(result.text) ? result.text.join('\n\n') : (result.text ?? '');
  const text = raw.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();

  if (!text) {
    throw new Error('No extractable text was found in this PDF. It may be an image-only scan.');
  }

  const safeTitle = params.fileName.replace(/\.pdf$/i, '').trim() || 'Uploaded Chess PDF';
  const sections = buildSectionsFromPlainText(text);
  const detectedMoves = detectChessMovesInText(text);

  const extracted: ExtractedSourceContent = {
    sourceType: 'pdf',
    title: safeTitle.slice(0, 160),
    sourceUrl: '',
    transcriptStatus: 'available',
    extractedText: text,
    sections,
    timestamps: [],
    hasTranscript: true,
    detectedMoves,
    cacheKey,
  };
  pdfSourceCache.set(cacheKey, extracted);
  return extracted;
}

export function extractTextContent(params: {
  rawText: string;
  title?: string;
}): ExtractedSourceContent {
  const cleaned = params.rawText.trim();
  if (cleaned.length < 10) {
    throw new Error('Please enter at least 10 characters of chess text, transcript, or PGN.');
  }

  const firstLine = cleaned.split(/\r?\n/)[0]?.trim() || '';
  const derivedTitle =
    params.title?.trim() ||
    (firstLine.length >= 4 && firstLine.length <= 90 ? firstLine : 'Chess Text Analysis');

  const sections = buildSectionsFromPlainText(cleaned);
  const timestamps = sections
    .filter((s) => s.timestamp)
    .slice(0, 20)
    .map((s) => `[${s.timestamp}] ${s.originalText.slice(0, 100)}`);
  const detectedMoves = detectChessMovesInText(cleaned);

  return {
    sourceType: 'text',
    title: derivedTitle.slice(0, 160),
    sourceUrl: '',
    transcriptStatus: 'available',
    extractedText: cleaned,
    sections,
    timestamps,
    hasTranscript: true,
    detectedMoves,
    cacheKey: `txt:${hashKey(derivedTitle + ':' + cleaned)}`,
  };
}

const webSourceCache = new TtlCache<ExtractedSourceContent>(120, 30 * 60 * 1000);
const WEB_FETCH_MAX_BYTES = 2 * 1024 * 1024;
const WEB_FETCH_TIMEOUT_MS = 10_000;
const WEB_MAX_REDIRECTS = 3;

function isPrivateOrBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    return isPrivateOrBlockedIpv4(ip);
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    const mappedMatch = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mappedMatch) return isPrivateOrBlockedIpv4(mappedMatch[1]);
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(ip)) return true;
    if (ip.startsWith('ff')) return true;
    return false;
  }
  return true;
}

interface ValidatedWebTarget {
  url: URL;
  hostname: string;
  pinnedAddress: string;
  pinnedFamily: 4 | 6;
}

async function resolveAndValidateWebTarget(rawUrl: string): Promise<ValidatedWebTarget> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid website URL (for example, https://example.com/article).');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Website links are restricted to public HTTP or HTTPS pages.');
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Website links are restricted to public HTTP/HTTPS pages.');
  }

  const unwrappedHost = host.replace(/^\[|\]$/g, '');
  const literalVersion = net.isIP(unwrappedHost);
  if (literalVersion === 4 || literalVersion === 6) {
    if (isPrivateOrBlockedIp(unwrappedHost)) {
      throw new Error('Website links are restricted to public HTTP/HTTPS pages.');
    }
    return {
      url: parsed,
      hostname: unwrappedHost,
      pinnedAddress: unwrappedHost,
      pinnedFamily: literalVersion,
    };
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.lookup(unwrappedHost, { all: true, verbatim: true });
  } catch {
    throw new Error('Could not resolve that website domain. Check the URL and try again.');
  }

  if (!resolved.length || resolved.some((entry) => isPrivateOrBlockedIp(entry.address))) {
    throw new Error('Website links are restricted to public HTTP/HTTPS pages.');
  }

  const first = resolved[0];
  return {
    url: parsed,
    hostname: unwrappedHost,
    pinnedAddress: first.address,
    pinnedFamily: first.family === 6 ? 6 : 4,
  };
}

interface PinnedHttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  bodyText: string;
}

function fetchPinnedUrl(
  target: ValidatedWebTarget,
  timeoutMs: number,
  maxBytes: number,
): Promise<PinnedHttpResponse> {
  return new Promise((resolve, reject) => {
    const isHttps = target.url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const port = target.url.port ? Number(target.url.port) : isHttps ? 443 : 80;
    const pathWithQuery = `${target.url.pathname || '/'}${target.url.search || ''}`;

    const req = transport.request(
      {
        protocol: target.url.protocol,
        hostname: target.hostname,
        port,
        path: pathWithQuery,
        method: 'GET',
        // Pin DNS resolution strictly to the pre-validated public IP (prevents DNS rebinding)
        lookup: (_host, options, cb) => {
          const pinned = { address: target.pinnedAddress, family: target.pinnedFamily };
          if (options && typeof options === 'object' && 'all' in options && options.all) {
            cb(null, [pinned]);
            return;
          }
          cb(null, pinned.address, pinned.family);
        },
        ...(isHttps ? { servername: target.hostname, rejectUnauthorized: true } : {}),
        headers: {
          Host: target.url.host,
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'identity',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const headers = res.headers;

        if (status >= 300 && status < 400) {
          res.resume();
          resolve({ status, headers, bodyText: '' });
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;
        let finished = false;

        const done = () => {
          if (finished) return;
          finished = true;
          const combined = Buffer.concat(chunks);
          resolve({ status, headers, bodyText: combined.toString('utf8') });
        };

        res.on('data', (chunk: Buffer) => {
          if (finished) return;
          total += chunk.byteLength;
          if (total > maxBytes) {
            const keep = Math.max(0, chunk.byteLength - (total - maxBytes));
            if (keep > 0) chunks.push(chunk.subarray(0, keep));
            res.destroy();
            done();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', done);
        res.on('close', done);
        res.on('error', (err) => {
          if (!finished) {
            finished = true;
            reject(err);
          }
        });
      },
    );

    req.setTimeout(timeoutMs, () => {
      const err = new Error('FETCH_TIMEOUT');
      err.name = 'AbortError';
      req.destroy(err);
    });

    req.on('error', reject);
    req.end();
  });
}

function extractReadableWebText(html: string): { title: string; text: string } {
  const titleMatch =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i) ||
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeHtmlEntities(titleMatch?.[1] ?? '').replace(/\s+/g, ' ').trim();

  // Prefer <article> or <main> body when substantial to skip menus and boilerplate
  const articleMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const rawScope =
    articleMatch && articleMatch[1].length > 600
      ? articleMatch[1]
      : mainMatch && mainMatch[1].length > 600
        ? mainMatch[1]
        : html;

  const stripped = rawScope
    .replace(/<(script|style|noscript|svg|iframe|canvas|form|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote|pre)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const lines = decodeHtmlEntities(stripped)
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 2);

  // Drop duplicate consecutive nav/chrome fragments
  const deduped: string[] = [];
  for (const line of lines) {
    if (deduped[deduped.length - 1] !== line) {
      deduped.push(line);
    }
  }

  return {
    title,
    text: deduped.join('\n\n').slice(0, 14_500).trim(),
  };
}

export async function extractWebPageContent(
  rawUrl: string,
  options?: { bypassCache?: boolean; titleOverride?: string },
): Promise<ExtractedSourceContent> {
  let target = await resolveAndValidateWebTarget(rawUrl);
  const normalizedUrl = target.url.toString();
  const cacheKey = `web:${hashKey(normalizedUrl)}`;

  if (!options?.bypassCache) {
    const cached = webSourceCache.get(cacheKey);
    if (cached && cached.hasTranscript) {
      return cached;
    }
  }

  let currentUrl = target.url;
  let finalResponse: PinnedHttpResponse | null = null;

  for (let hop = 0; hop <= WEB_MAX_REDIRECTS; hop++) {
    let resp: PinnedHttpResponse;
    try {
      resp = await fetchPinnedUrl(target, WEB_FETCH_TIMEOUT_MS, WEB_FETCH_MAX_BYTES);
    } catch (err) {
      const isAbort = (err as Error)?.name === 'AbortError';
      throw new Error(
        isAbort
          ? 'Fetching that website timed out. Check the link or paste the article text instead.'
          : 'Could not reach that website right now. Check the URL or paste the text instead.',
      );
    }

    if (resp.status >= 300 && resp.status < 400) {
      const rawLocation = resp.headers.location;
      const location = Array.isArray(rawLocation) ? rawLocation[0] : rawLocation;
      if (!location || hop === WEB_MAX_REDIRECTS) {
        throw new Error('The website redirected too many times. Open it directly and paste the text instead.');
      }
      const redirected = new URL(location, currentUrl).toString();
      target = await resolveAndValidateWebTarget(redirected);
      currentUrl = target.url;
      continue;
    }

    finalResponse = resp;
    break;
  }

  if (!finalResponse) {
    throw new Error('Could not load content from that website URL.');
  }

  if (finalResponse.status === 404) {
    throw new Error('That webpage could not be found (404). Verify the URL and try again.');
  }
  if (finalResponse.status === 401 || finalResponse.status === 403) {
    throw new Error('That website restricted automated reading (access denied). Paste the article text instead.');
  }
  if (finalResponse.status === 429) {
    throw new Error('That website rate-limited the request. Wait a moment and retry, or paste the text instead.');
  }
  if (finalResponse.status < 200 || finalResponse.status >= 300) {
    throw new Error(`The website returned an error (${finalResponse.status}). Try again or paste the text instead.`);
  }

  const rawContentType = finalResponse.headers['content-type'];
  const contentType = (Array.isArray(rawContentType) ? rawContentType[0] : rawContentType || '').toLowerCase();
  if (
    contentType &&
    !contentType.includes('text/html') &&
    !contentType.includes('application/xhtml+xml') &&
    !contentType.includes('text/plain')
  ) {
    throw new Error('That URL does not point to a readable HTML or text webpage. For PDFs, use the PDF Upload tab.');
  }

  const body = finalResponse.bodyText;
  const extracted = contentType.includes('text/plain')
    ? { title: '', text: body.replace(/\r/g, '').trim().slice(0, 14_500) }
    : extractReadableWebText(body);

  if (extracted.text.length < 40) {
    throw new Error(
      'No readable article text was found on that webpage (it may rely heavily on JavaScript or require sign-in). Paste the text in the Text / PGN tab instead.',
    );
  }

  const derivedTitle =
    options?.titleOverride?.trim() ||
    extracted.title ||
    currentUrl.hostname.replace(/^www\./, '');
  const sections = buildSectionsFromPlainText(extracted.text, 900);
  const detectedMoves = detectChessMovesInText(`${derivedTitle}\n${extracted.text}`);

  const result: ExtractedSourceContent = {
    sourceType: 'web',
    title: derivedTitle.slice(0, 160),
    sourceUrl: currentUrl.toString().slice(0, 500),
    transcriptStatus: 'available',
    extractedText: extracted.text,
    sections,
    timestamps: [],
    hasTranscript: true,
    detectedMoves,
    cacheKey,
  };

  webSourceCache.set(cacheKey, result);
  return result;
}

