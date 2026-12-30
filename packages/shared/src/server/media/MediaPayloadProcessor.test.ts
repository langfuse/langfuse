import { describe, expect, it, vi } from "vitest";

import { transformMediaPayload } from "./MediaPayloadProcessor";
import {
  DATA_URI,
  DATA_URI_PUNCTUATIONS,
  MEDIA_ID,
  MIXED_STRINGIFIED_VALUE,
  PNG_BASE64,
  REPEATED_DATA_PREFIX,
  REPEATED_DATA_URI_VALUE,
  TEXT_BASE64,
  TEXT_DATA_URI,
  providerMediaCases,
} from "./__tests__/MediaPayloadProcessor.fixtures";

const MEDIA_REFERENCE = `@@@langfuseMedia:type=image/png|id=${MEDIA_ID}|source=base64_data_uri@@@`;

describe("transformMediaPayload", () => {
  it("does not inspect ordinary text containing data prefixes", async () => {
    const processCandidate = vi.fn();
    const onInvalidCandidate = vi.fn();
    const onDetectionPath = vi.fn();
    const value = "data: is a label, not necessarily an encoded media value";

    const transformed = await transformMediaPayload(value, {
      processCandidate,
      onInvalidCandidate,
      onIgnoredCandidate: vi.fn(),
      onDetectionPath,
    });

    expect(transformed.value).toBe(value);
    expect(processCandidate).not.toHaveBeenCalled();
    expect(onInvalidCandidate).not.toHaveBeenCalled();
    expect(onDetectionPath).not.toHaveBeenCalled();
  });

  it("ignores data prefixes embedded in a larger identifier", async () => {
    const processCandidate = vi.fn();
    const onInvalidCandidate = vi.fn();
    const onIgnoredCandidate = vi.fn();
    const value = `metadata:image/png;base64,${PNG_BASE64}`;

    const transformed = await transformMediaPayload(value, {
      processCandidate,
      onInvalidCandidate,
      onIgnoredCandidate,
      onDetectionPath: vi.fn(),
    });

    expect(transformed.value).toBe(value);
    expect(processCandidate).not.toHaveBeenCalled();
    expect(onInvalidCandidate).not.toHaveBeenCalled();
    expect(onIgnoredCandidate).toHaveBeenCalledWith(
      "data_uri",
      "implausible_data_uri_prefix",
    );
  });

  it("scans adversarial repeated data prefixes in linear time", async () => {
    const processCandidate = vi.fn().mockResolvedValue(MEDIA_REFERENCE);
    const onDetectionPath = vi.fn();
    const repeatedPrefixes = REPEATED_DATA_PREFIX;
    const value = REPEATED_DATA_URI_VALUE;
    const startedAt = performance.now();

    const transformed = await transformMediaPayload(value, {
      processCandidate,
      onInvalidCandidate: vi.fn(),
      onIgnoredCandidate: vi.fn(),
      onDetectionPath,
    });
    const elapsedMs = performance.now() - startedAt;

    expect(transformed.value).toBe(`${repeatedPrefixes}${MEDIA_REFERENCE}`);
    expect(elapsedMs).toBeLessThan(1_000);
    expect(processCandidate).toHaveBeenCalledTimes(1);
    expect(onDetectionPath).toHaveBeenCalledOnce();
    expect(onDetectionPath).toHaveBeenCalledWith(
      "data_uri",
      Buffer.byteLength(value, "utf8"),
    );
  });

  it("processes each embedded data URI occurrence independently", async () => {
    const processCandidate = vi.fn().mockResolvedValue(MEDIA_REFERENCE);
    const onDetectionPath = vi.fn();
    const dataUri = DATA_URI;

    const transformed = await transformMediaPayload(
      `${dataUri} between ${dataUri}`,
      {
        processCandidate,
        onInvalidCandidate: vi.fn(),
        onIgnoredCandidate: vi.fn(),
        onDetectionPath,
      },
    );

    expect(transformed.value).toBe(
      `${MEDIA_REFERENCE} between ${MEDIA_REFERENCE}`,
    );
    expect(processCandidate).toHaveBeenCalledTimes(2);
    expect(onDetectionPath).toHaveBeenCalledOnce();
    expect(onDetectionPath).toHaveBeenCalledWith(
      "data_uri",
      Buffer.byteLength(`${dataUri} between ${dataUri}`, "utf8"),
    );
  });

  it.each(["\n", "\r\n", " \n"])(
    "keeps base64 wrapped onto the next line inline (line break %j)",
    async (lineBreak) => {
      const processCandidate = vi.fn().mockResolvedValue(MEDIA_REFERENCE);
      // One transparent pixel, wrapped inside its image data.
      const firstLine =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhf";
      const rest = "DwAChwGA60e6kgAAAABJRU5ErkJggg==";
      const params = {
        processCandidate,
        onInvalidCandidate: vi.fn(),
        onIgnoredCandidate: vi.fn(),
        onDetectionPath: vi.fn(),
      };
      // The second break leaves a last line that is not a whole base64 group.
      const png = firstLine + rest;
      for (const split of [firstLine.length, png.length - 6]) {
        const wrapped = `see data:image/png;base64,${png.slice(0, split)}${lineBreak}${png.slice(split)} end`;

        expect((await transformMediaPayload(wrapped, params)).value).toBe(
          wrapped,
        );
      }
      expect(processCandidate).not.toHaveBeenCalled();

      // A caption on the next line does not continue the media, and neither
      // does anything after base64 that ended in padding.
      for (const caption of [
        "the end",
        "width=100",
        "/home/user/projects/app/out.png",
      ]) {
        const captioned = `see data:image/png;base64,${firstLine}${rest}${lineBreak}${caption}`;
        expect((await transformMediaPayload(captioned, params)).value).toBe(
          `see ${MEDIA_REFERENCE}${lineBreak}${caption}`,
        );
      }
    },
  );

  it("keeps base64 inline when a short unpadded line follows it", async () => {
    const processCandidate = vi.fn().mockResolvedValue(MEDIA_REFERENCE);
    const params = {
      processCandidate,
      onInvalidCandidate: vi.fn(),
      onIgnoredCandidate: vi.fn(),
      onDetectionPath: vi.fn(),
    };
    // One pixel. Each prefix of it is a cut-off file.
    const gif = "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAkQBADs";

    for (let split = 1; split < gif.length; split += 1) {
      const wrapped = `data:image/gif;base64,${gif.slice(0, split)}\n${gif.slice(split)}`;
      for (const payload of [wrapped, JSON.stringify({ image: wrapped })]) {
        expect((await transformMediaPayload(payload, params)).value).toBe(
          payload,
        );
      }
    }
    expect(processCandidate).not.toHaveBeenCalled();

    // The same image ends where its line does when no base64 follows.
    for (const after of ["", "\n", "\n(one pixel)"]) {
      expect(
        (
          await transformMediaPayload(
            `data:image/gif;base64,${gif}${after}`,
            params,
          )
        ).value,
      ).toBe(`${MEDIA_REFERENCE}${after}`);
    }
  });

  it("keeps an image data URI under 16 bytes inline", async () => {
    const processCandidate = vi.fn().mockResolvedValue(MEDIA_REFERENCE);
    const onIgnoredCandidate = vi.fn();
    const params = {
      processCandidate,
      onInvalidCandidate: vi.fn(),
      onIgnoredCandidate,
      onDetectionPath: vi.fn(),
    };
    const placeholder = `see data:image/png;base64,${Buffer.alloc(15).toString("base64")} end`;

    expect((await transformMediaPayload(placeholder, params)).value).toBe(
      placeholder,
    );
    expect(processCandidate).not.toHaveBeenCalled();
    expect(onIgnoredCandidate).toHaveBeenCalledWith(
      "data_uri",
      "placeholder_image",
    );

    // The size floor applies to images only.
    expect(
      (await transformMediaPayload("data:text/plain;base64,aGk", params)).value,
    ).toBe(MEDIA_REFERENCE);
    expect(processCandidate).toHaveBeenCalledOnce();
  });

  it.each([true, false])(
    "processes inline media between references (upload succeeds: %s)",
    async (uploadSucceeds) => {
      const value = `${MEDIA_REFERENCE} caption ${DATA_URI} ${MEDIA_REFERENCE}`;
      const processCandidate = vi
        .fn()
        .mockResolvedValue(uploadSucceeds ? MEDIA_REFERENCE : undefined);

      const transformed = await transformMediaPayload(value, {
        processCandidate,
        onInvalidCandidate: vi.fn(),
        onIgnoredCandidate: vi.fn(),
        onDetectionPath: vi.fn(),
      });

      expect(processCandidate).toHaveBeenCalledOnce();
      expect(processCandidate).toHaveBeenCalledWith(
        expect.objectContaining({ encodedData: PNG_BASE64 }),
      );
      expect(transformed.value).toBe(
        uploadSucceeds ? value.replace(DATA_URI, MEDIA_REFERENCE) : value,
      );
    },
  );

  it.each(DATA_URI_PUNCTUATIONS)(
    "processes an embedded Data URI followed by %s",
    async (punctuation) => {
      const processCandidate = vi.fn().mockResolvedValue(MEDIA_REFERENCE);
      const dataUri = DATA_URI;

      const transformed = await transformMediaPayload(
        `media: ${dataUri}${punctuation}`,
        {
          processCandidate,
          onInvalidCandidate: vi.fn(),
          onIgnoredCandidate: vi.fn(),
          onDetectionPath: vi.fn(),
        },
      );

      expect(transformed.value).toBe(`media: ${MEDIA_REFERENCE}${punctuation}`);
      expect(processCandidate).toHaveBeenCalledOnce();
    },
  );

  it("processes Data URIs with media type parameters", async () => {
    const processCandidate = vi.fn().mockResolvedValue(MEDIA_REFERENCE);
    const dataUri = TEXT_DATA_URI;

    const transformed = await transformMediaPayload(`file: ${dataUri}`, {
      processCandidate,
      onInvalidCandidate: vi.fn(),
      onIgnoredCandidate: vi.fn(),
      onDetectionPath: vi.fn(),
    });

    expect(transformed.value).toBe(`file: ${MEDIA_REFERENCE}`);
    expect(processCandidate).toHaveBeenCalledWith({
      encodedData: TEXT_BASE64,
      encoding: "base64",
      contentType: "text/plain",
      kind: "data_uri",
      source: "base64_data_uri",
    });
  });

  it("reports checks of shape-based stringified JSON", async () => {
    const onDetectionPath = vi.fn();

    await transformMediaPayload(
      JSON.stringify(providerMediaCases[0].value, null, 2),
      {
        processCandidate: vi.fn().mockResolvedValue(MEDIA_REFERENCE),
        onInvalidCandidate: vi.fn(),
        onIgnoredCandidate: vi.fn(),
        onDetectionPath,
      },
    );

    expect(onDetectionPath).toHaveBeenCalledOnce();
    expect(onDetectionPath).toHaveBeenCalledWith(
      "stringified_json",
      expect.any(Number),
    );
  });

  it("processes Data URIs and raw base64 shapes in the same stringified JSON", async () => {
    const processCandidate = vi.fn().mockResolvedValue(MEDIA_REFERENCE);
    const value = MIXED_STRINGIFIED_VALUE;

    const transformed = await transformMediaPayload(value, {
      processCandidate,
      onInvalidCandidate: vi.fn(),
      onIgnoredCandidate: vi.fn(),
      onDetectionPath: vi.fn(),
    });

    expect(JSON.parse(transformed.value as string)).toEqual({
      image: MEDIA_REFERENCE,
      document: {
        type: "base64",
        media_type: "image/png",
        data: MEDIA_REFERENCE,
      },
    });
    expect(processCandidate).toHaveBeenCalledTimes(2);
  });

  it("does not parse generic stringified JSON with data-like keys", async () => {
    const processCandidate = vi.fn();
    const onDetectionPath = vi.fn();
    const value = JSON.stringify({
      metadata: {
        type: "record",
        media_type: "report",
        data: "ordinary application data",
      },
    });

    const transformed = await transformMediaPayload(value, {
      processCandidate,
      onInvalidCandidate: vi.fn(),
      onIgnoredCandidate: vi.fn(),
      onDetectionPath,
    });

    expect(transformed.value).toBe(value);
    expect(processCandidate).not.toHaveBeenCalled();
    expect(onDetectionPath).not.toHaveBeenCalled();
  });

  it("processes structured normalized payloads without serializing them first", async () => {
    const onDetectionPath = vi.fn();
    const value = { messages: [structuredClone(providerMediaCases[0].value)] };

    const transformed = await transformMediaPayload(value, {
      processCandidate: vi.fn().mockResolvedValue(MEDIA_REFERENCE),
      onInvalidCandidate: vi.fn(),
      onIgnoredCandidate: vi.fn(),
      onDetectionPath,
    });

    expect(transformed.value).toBe(value);
    expect(value.messages[0]?.data).toBe(MEDIA_REFERENCE);
    expect(onDetectionPath).toHaveBeenCalledWith(
      "structured_payload",
      Buffer.byteLength(PNG_BASE64, "utf8"),
    );
  });

  it("replaces an own __proto__ field without invoking its setter", async () => {
    const dataUri = `data:image/png;base64,${PNG_BASE64}`;
    const value: Record<string, unknown> = {};
    const originalPrototype = Object.getPrototypeOf(value);
    Object.defineProperty(value, "__proto__", {
      configurable: true,
      enumerable: true,
      get: () => dataUri,
      set: (replacement: unknown) => {
        Object.setPrototypeOf(value, { polluted: replacement });
      },
    });

    await transformMediaPayload(value, {
      processCandidate: vi.fn().mockResolvedValue(MEDIA_REFERENCE),
      onInvalidCandidate: vi.fn(),
      onIgnoredCandidate: vi.fn(),
      onDetectionPath: vi.fn(),
    });

    expect(Object.getPrototypeOf(value)).toBe(originalPrototype);
    expect(Object.getOwnPropertyDescriptor(value, "__proto__")?.value).toBe(
      MEDIA_REFERENCE,
    );
  });

  it("replaces a structured media field without invoking its setter", async () => {
    const setter = vi.fn();
    const value: Record<string, unknown> = {
      type: "base64",
      media_type: "image/png",
    };
    Object.defineProperty(value, "data", {
      configurable: true,
      enumerable: true,
      get: () => PNG_BASE64,
      set: setter,
    });

    await transformMediaPayload(value, {
      processCandidate: vi.fn().mockResolvedValue(MEDIA_REFERENCE),
      onInvalidCandidate: vi.fn(),
      onIgnoredCandidate: vi.fn(),
      onDetectionPath: vi.fn(),
    });

    expect(setter).not.toHaveBeenCalled();
    expect(Object.getOwnPropertyDescriptor(value, "data")?.value).toBe(
      MEDIA_REFERENCE,
    );
  });
});
