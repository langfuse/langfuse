import type { FilePart, ModelMessage } from "ai";

import { env } from "../../env";
import { OBSERVATION_FIELD_SIZE_LIMIT_MEDIA_SOURCE } from "../../domain/media";
import { parseS3Uri } from "../../utils/s3Uri";
import { createExternalMediaObjectResolver } from "../ee/externalMediaStorage/client";
import { prisma } from "../../db";
import {
  MEDIA_REFERENCE_PATTERN,
  MediaReferenceStringSchema,
} from "../../utils/IORepresentation/chatML/types";
import { getMediaDownloadUrl } from "../media/getMediaDownloadUrl";
import { getS3MediaStorageClient } from "../s3";
import { isS3SlowDownError } from "../services/s3ThrottleError";
import { mapChatMessagesToModelMessages } from "./ai-sdk/messages";
import { LangfuseNotFoundError } from "../../errors/NotFoundError";
import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { ServiceUnavailableError } from "../../errors/ServiceUnavailableError";
import { OutboundUrlValidationError } from "../outbound-url/parse";
import { LLMValidationError } from "./errors";
import type { ChatMessage } from "./types";
import { LLMAdapter } from "./types";

const EVALUATOR_MEDIA_SIGNED_URL_TTL_SECONDS = 120;

const MEDIA_TYPE_ALIASES: Record<string, string> = {
  "image/jpg": "image/jpeg",
  "audio/mp3": "audio/mpeg",
  "audio/x-wav": "audio/wav",
  "audio/x-aiff": "audio/aiff",
};

// Union of documented input formats across the main provider families. This
// only decides whether Langfuse turns a reference into a FilePart; the selected
// adapter/model remains authoritative and may reject a format.
// OpenAI: https://platform.openai.com/docs/guides/images-vision
// Anthropic: https://platform.claude.com/docs/en/build-with-claude/vision
// Gemini: https://ai.google.dev/gemini-api/docs/file-input-methods
const MEDIA_TYPE_BY_EXTENSION = new Map(
  Object.entries({
    jpeg: "image/jpeg",
    jpg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
    heic: "image/heic",
    heif: "image/heif",
    pdf: "application/pdf",
    txt: "text/plain",
    csv: "text/csv",
    md: "text/markdown",
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    wav: "audio/wav",
    aac: "audio/aac",
    flac: "audio/flac",
    ogg: "audio/ogg",
    aiff: "audio/aiff",
    mp4: "video/mp4",
    mpeg: "video/mpeg",
    mov: "video/quicktime",
    webm: "video/webm",
    flv: "video/x-flv",
    avi: "video/x-msvideo",
    wmv: "video/x-ms-wmv",
    "3gp": "video/3gpp",
  }),
);
const EVALUATOR_MEDIA_TYPES = new Set(MEDIA_TYPE_BY_EXTENSION.values());
// Only match at the start of a token so URLs that merely contain `s3://`
// (e.g. `...?uri=s3://...`) are not split apart. The URI body is scanned with
// balanced parentheses so `photo(1).png` stays intact while `(s3://a)(s3://b)`
// stops at the outer `)`.
const S3_URI_START_PATTERN = /(?<![^\s"'([{<`])s3:\/\//;
const S3_URI_HARD_END = /[\s"'<>`\\\]}]/;
const REFERENCE_PATTERN = new RegExp(
  [MEDIA_REFERENCE_PATTERN.source, S3_URI_START_PATTERN.source].join("|"),
  "g",
);

const EVALUATOR_MEDIA_URL_UNSUPPORTED_ADAPTERS = new Set<LLMAdapter>([
  // Bedrock Converse accepts inline bytes and S3 locations, but not HTTP(S) URLs.
  // https://github.com/aws-samples/amazon-bedrock-samples/issues/684
  LLMAdapter.Bedrock,
]);

export function normalizeEvaluatorMediaType(mediaType: string) {
  const normalized = mediaType.trim().toLowerCase();
  return MEDIA_TYPE_ALIASES[normalized] ?? normalized;
}

export function isEvaluatorMediaTypeSupported(mediaType: string) {
  return EVALUATOR_MEDIA_TYPES.has(normalizeEvaluatorMediaType(mediaType));
}

export type EvaluatorMediaTransport = "url" | "inline" | "disabled";

type ResolvedMedia = {
  url: string;
  mediaType: string;
  contentLength?: number;
  bucketName?: string;
  bucketPath?: string;
  downloadBytes?: (maxBytes: number) => Promise<Uint8Array>;
};
export type EvaluatorMediaResolver = (params: {
  projectId: string;
  mediaId: string;
  mediaType: string;
}) => Promise<ResolvedMedia | null>;

/**
 * Resolves a Langfuse media id only inside its owning project and signs the
 * stored object without downloading it through the Langfuse server.
 */
export const resolveProjectMedia: EvaluatorMediaResolver = async ({
  projectId,
  mediaId,
  mediaType,
}) => {
  const media = await prisma.media.findUnique({
    where: { projectId_id: { projectId, id: mediaId } },
  });
  if (
    !media ||
    (media.uploadHttpStatus !== 200 && media.uploadHttpStatus !== 201)
  ) {
    return null;
  }

  const storedMediaType = normalizeEvaluatorMediaType(media.contentType);
  if (
    !EVALUATOR_MEDIA_TYPES.has(storedMediaType) ||
    storedMediaType !== normalizeEvaluatorMediaType(mediaType)
  ) {
    throw new LLMValidationError({
      code: "invalid-request",
      message: `Media asset ${mediaId} does not match the referenced media type`,
    });
  }

  const url = await getMediaDownloadUrl({
    storageService: getS3MediaStorageClient(media.bucketName),
    bucketPath: media.bucketPath,
    contentType: media.contentType,
    ttlSeconds: EVALUATOR_MEDIA_SIGNED_URL_TTL_SECONDS,
  }).catch((err: unknown) => {
    if (err instanceof LangfuseNotFoundError) return null;
    throw err;
  });
  if (!url) return null;
  return {
    url,
    mediaType: storedMediaType,
    contentLength: Number(media.contentLength),
    bucketName: media.bucketName,
    bucketPath: media.bucketPath,
  };
};

export function resolveEvaluatorMediaTransport(params: {
  configured: EvaluatorMediaTransport | undefined;
  cloudRegion: string | undefined;
}): EvaluatorMediaTransport {
  if (params.configured) return params.configured;
  return params.cloudRegion ? "url" : "inline";
}

async function fetchMediaBytes(
  url: string,
  maxBytes: number,
): Promise<Uint8Array> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    throw new Error(`Media download failed with status ${response.status}`);
  }

  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new Error("Media download exceeds the inline byte limit");
  }
  if (!response.body) return new Uint8Array();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    byteLength += value.byteLength;
    if (byteLength > maxBytes) {
      await reader.cancel();
      throw new Error("Media download exceeds the inline byte limit");
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Maps Langfuse chat messages to AI SDK messages. After adapter-specific role
 * normalization, URL and inline modes expand supported media references in
 * user and assistant text into ordered FileParts. Other roles remain plain
 * text. Disabled mode leaves every reference as plain text and performs no
 * media lookup.
 */
export async function compileLangfuseMediaMessages(params: {
  projectId: string;
  messages: ChatMessage[];
  adapter: LLMAdapter;
  transport?: EvaluatorMediaTransport;
  resolveMedia?: EvaluatorMediaResolver;
  resolveExternalMedia?: ReturnType<typeof createExternalMediaObjectResolver>;
  fetchMedia?: (url: string) => Promise<Uint8Array>;
  maxInlineMediaBytes?: number;
}): Promise<{
  providerMessages: ModelMessage[];
  traceMessages: Array<{ role: string; content: unknown }>;
}> {
  const transport =
    params.transport ??
    resolveEvaluatorMediaTransport({
      configured: env.LANGFUSE_EVALUATOR_MEDIA_TRANSPORT,
      cloudRegion: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
    });
  if (transport === "disabled") {
    const messages = mapChatMessagesToModelMessages(params.messages, {
      adapter: params.adapter,
    });
    return { providerMessages: messages, traceMessages: messages };
  }

  // Normalize roles and tool messages before adding media parts so the final
  // payload follows the selected adapter's message contract.
  const modelMessages = mapChatMessagesToModelMessages(params.messages, {
    adapter: params.adapter,
  });
  const resolveMedia = params.resolveMedia ?? resolveProjectMedia;
  const resolveExternalMedia =
    params.resolveExternalMedia ??
    createExternalMediaObjectResolver(params.projectId);
  const skipFiles =
    transport === "url" &&
    EVALUATOR_MEDIA_URL_UNSUPPORTED_ADAPTERS.has(params.adapter);
  const maxInlineMediaBytes =
    params.maxInlineMediaBytes ?? env.LANGFUSE_EVALUATOR_MEDIA_INLINE_MAX_BYTES;
  const fetchMedia =
    params.fetchMedia ??
    ((url: string) => fetchMediaBytes(url, maxInlineMediaBytes));

  // Compile independent messages concurrently. Media references within each
  // message are also resolved in parallel below.
  const compiledMessages = await Promise.all(
    modelMessages.map(async (message) => {
      if (typeof message.content !== "string") {
        return { providerMessage: message, traceMessage: message };
      }
      if (message.role !== "user" && message.role !== "assistant") {
        return { providerMessage: message, traceMessage: message };
      }

      const references = getReferences(message.content);
      if (references.length === 0) {
        return { providerMessage: message, traceMessage: message };
      }
      const matches = skipFiles
        ? []
        : references.filter((reference) => reference.supported);

      // Promise.all keeps files in source order even when downloads finish out of order.
      const resolvedFiles = await Promise.all(
        matches.map(async (match) => {
          let resolved: ResolvedMedia | null;
          if (match.mediaId === undefined) {
            try {
              const external = await resolveExternalMedia({
                uri: match.referenceString,
                ttlSeconds: EVALUATOR_MEDIA_SIGNED_URL_TTL_SECONDS,
              });
              if (!external) return null;
              resolved = { ...external, mediaType: match.mediaType };
            } catch (error) {
              throw toExternalMediaError(error);
            }
          } else {
            resolved = await resolveMedia({
              projectId: params.projectId,
              mediaId: match.mediaId,
              mediaType: match.mediaType,
            });
            if (!resolved) {
              throw new LLMValidationError({
                code: "media-not-found",
                message: `Media asset ${match.mediaId} was not found in this project`,
              });
            }
          }

          let data: URL | Uint8Array;
          if (transport === "url") {
            data = new URL(resolved.url);
          } else {
            try {
              if (
                (match.mediaId === undefined &&
                  resolved.contentLength === undefined) ||
                (resolved.contentLength !== undefined &&
                  resolved.contentLength > maxInlineMediaBytes)
              ) {
                throw new InvalidRequestError(
                  "Media object exceeds the inline byte limit",
                );
              }
              if (!params.fetchMedia && resolved.downloadBytes) {
                data = await resolved.downloadBytes(maxInlineMediaBytes);
              } else if (
                !params.fetchMedia &&
                resolved.bucketName &&
                resolved.bucketPath
              ) {
                data = await getS3MediaStorageClient(
                  resolved.bucketName,
                ).downloadBytes(resolved.bucketPath, maxInlineMediaBytes);
              } else {
                data = await fetchMedia(resolved.url);
              }
              if (data.byteLength > maxInlineMediaBytes) {
                throw new InvalidRequestError(
                  "Media download exceeds the inline byte limit",
                );
              }
            } catch (cause) {
              if (match.mediaId === undefined)
                throw toExternalMediaError(cause);
              throw new LLMValidationError({
                code: "invalid-request",
                message: `Media asset ${match.mediaId} could not be loaded for inline model input`,
                cause,
              });
            }
          }

          return {
            match,
            file: {
              type: "file",
              data,
              mediaType: normalizeEvaluatorMediaType(resolved.mediaType),
            } satisfies FilePart,
          };
        }),
      );

      const files = new Map<MediaReference, FilePart>();
      for (const entry of resolvedFiles) {
        if (entry) files.set(entry.match, entry.file);
      }
      const content = buildContent<FilePart>(
        message.content,
        references,
        (match) => files.get(match),
      );
      const traceContent = buildContent(message.content, references, (match) =>
        match.mediaId !== undefined
          ? {
              type: "file" as const,
              data: match.referenceString,
              mediaType: match.mediaType,
            }
          : undefined,
      );
      return {
        providerMessage: { ...message, content } satisfies ModelMessage,
        traceMessage: { ...message, content: traceContent },
      };
    }),
  );

  return {
    providerMessages: compiledMessages.map(
      ({ providerMessage }) => providerMessage,
    ),
    traceMessages: compiledMessages.map(({ traceMessage }) => traceMessage),
  };
}

const RETRYABLE_STORAGE_ERROR_CODES = new Set([
  "SlowDown",
  "Throttling",
  "ThrottlingException",
  "ThrottledException",
  "RequestThrottled",
  "RequestThrottledException",
  "TooManyRequestsException",
  "RequestLimitExceeded",
  "LimitExceededException",
  "ProvisionedThroughputExceededException",
  "PriorRequestNotComplete",
  "RequestTimeout",
  "RequestTimeoutException",
  "ExpiredToken",
  "ExpiredTokenException",
  "IDPCommunicationError",
]);

function isRetryableStorageClientError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  if (isS3SlowDownError(error)) return true;
  const candidate = error as {
    $retryable?: unknown;
    name?: unknown;
    Code?: unknown;
    code?: unknown;
  };
  if (candidate.$retryable !== undefined) return true;
  return [candidate.name, candidate.Code, candidate.code].some(
    (code) =>
      typeof code === "string" && RETRYABLE_STORAGE_ERROR_CODES.has(code),
  );
}

/**
 * Maps permanent external media failures to terminal validation errors.
 * Transient failures must remain eligible for job retries.
 */
function toExternalMediaError(error: unknown): unknown {
  if (error instanceof LLMValidationError) return error;

  // Storage clients wrap the original failure in `cause`, so inspect the chain.
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    // The evaluator searches the entire cause chain for provider DNS errors
    // and timeouts. A storage outage must not pause the model connection.
    if (
      (current instanceof OutboundUrlValidationError &&
        current.code === "dns-lookup-failed") ||
      (current instanceof Error &&
        (current.name === "TimeoutError" || current.name === "AbortError"))
    ) {
      return new ServiceUnavailableError(
        "External media storage is unreachable",
      );
    }
    if (isRetryableStorageClientError(current)) {
      return error;
    }
    if (current instanceof LangfuseNotFoundError) {
      return new LLMValidationError({
        code: "media-not-found",
        message: "External media object was not found in storage",
        cause: error,
      });
    }
    const status = (current as { $metadata?: { httpStatusCode?: number } })
      .$metadata?.httpStatusCode;
    const permanent =
      current instanceof InvalidRequestError ||
      current instanceof OutboundUrlValidationError ||
      (status !== undefined &&
        status >= 400 &&
        status < 500 &&
        status !== 408 &&
        status !== 429);
    if (permanent) {
      return new LLMValidationError({
        code: "invalid-request",
        message: "External media object could not be loaded for model input",
        cause: error,
      });
    }
    current = (current as { cause?: unknown }).cause;
  }
  return error;
}

type MediaReference = {
  index: number;
  mediaId?: string;
  mediaType: string;
  referenceString: string;
  supported: boolean;
};

function buildContent<T>(
  content: string,
  references: MediaReference[],
  fileFor: (match: MediaReference) => T | undefined,
): string | Array<T | { type: "text"; text: string }> {
  const parts: Array<T | { type: "text"; text: string }> = [];
  let cursor = 0;
  for (const reference of references) {
    const file = fileFor(reference);
    if (file === undefined) continue;
    if (reference.index > cursor) {
      parts.push({
        type: "text",
        text: content.slice(cursor, reference.index),
      });
    }
    parts.push(file);
    cursor = reference.index + reference.referenceString.length;
  }
  if (parts.length === 0) return content;
  if (cursor < content.length) {
    parts.push({ type: "text", text: content.slice(cursor) });
  }
  return parts;
}

function scanBalancedS3Uri(content: string, startIndex: number): string {
  let end = startIndex + "s3://".length;
  let openParens = 0;
  while (end < content.length) {
    const char = content.charAt(end);
    if (
      S3_URI_HARD_END.test(char) ||
      content.startsWith("@@@langfuseMedia:", end)
    )
      break;
    if (char === "(") {
      openParens++;
    } else if (char === ")") {
      if (openParens === 0) break;
      openParens--;
    }
    end++;
  }
  return content.slice(startIndex, end);
}

function getReferences(content: string): MediaReference[] {
  const references: MediaReference[] = [];
  const pattern = new RegExp(REFERENCE_PATTERN.source, REFERENCE_PATTERN.flags);
  let match = pattern.exec(content);
  while (match !== null) {
    if (match[0] === "s3://") {
      const raw = scanBalancedS3Uri(content, match.index);
      pattern.lastIndex = Math.max(pattern.lastIndex, match.index + raw.length);
      const uri = raw.replace(/[.,;:!?]+$/, "");
      const parsed = parseS3Uri(uri);
      const extension = parsed?.key.match(/\.([a-z0-9]+)$/i)?.[1];
      const mediaType =
        extension && MEDIA_TYPE_BY_EXTENSION.get(extension.toLowerCase());
      if (mediaType) {
        references.push({
          index: match.index,
          mediaType,
          referenceString: uri,
          supported: true,
        });
      }
      match = pattern.exec(content);
      continue;
    }
    const parsed = MediaReferenceStringSchema.safeParse(match[0]);
    if (parsed.success) {
      const mediaType = normalizeEvaluatorMediaType(parsed.data.type);
      references.push({
        index: match.index,
        mediaId: parsed.data.id,
        mediaType,
        referenceString: match[0],
        supported:
          EVALUATOR_MEDIA_TYPES.has(mediaType) &&
          parsed.data.source !== OBSERVATION_FIELD_SIZE_LIMIT_MEDIA_SOURCE,
      });
    }
    match = pattern.exec(content);
  }
  return references;
}
