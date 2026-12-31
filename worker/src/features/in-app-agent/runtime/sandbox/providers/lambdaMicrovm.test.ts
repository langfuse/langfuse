import { beforeEach, describe, expect, it, vi } from "vitest";

const microvmSendMock = vi.fn();

vi.mock("@aws-sdk/client-lambda-microvms", () => {
  class LambdaMicrovmsClient {
    send = microvmSendMock;
  }

  class CreateMicrovmAuthTokenCommand {
    constructor(public readonly input: unknown) {}
  }

  class GetMicrovmCommand {
    constructor(public readonly input: unknown) {}
  }

  class ResumeMicrovmCommand {
    constructor(public readonly input: unknown) {}
  }

  class RunMicrovmCommand {
    constructor(public readonly input: unknown) {}
  }

  class SuspendMicrovmCommand {
    constructor(public readonly input: unknown) {}
  }

  class TerminateMicrovmCommand {
    constructor(public readonly input: unknown) {}
  }

  return {
    CreateMicrovmAuthTokenCommand,
    GetMicrovmCommand,
    LambdaMicrovmsClient,
    ResumeMicrovmCommand,
    RunMicrovmCommand,
    SuspendMicrovmCommand,
    TerminateMicrovmCommand,
  };
});

describe("in-app agent lambda microvm sandbox provider", () => {
  beforeEach(() => {
    microvmSendMock.mockReset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("uses suspend for suspendSession and terminate for terminateSession", async () => {
    const { createLambdaMicrovmSandboxProvider } =
      await import("./lambdaMicrovm");

    const provider = createLambdaMicrovmSandboxProvider({
      imageIdentifier: "image-1",
      executionRoleArn: "arn:aws:iam::123456789012:role/sandbox",
      egressNetworkConnectorArn:
        "arn:aws:lambda:us-east-1:123456789012:network-connector:deny-all",
      region: "us-east-1",
    });

    await provider.suspendSession?.({ sessionId: "microvm-1" });
    await provider.terminateSession?.({ sessionId: "microvm-1" });

    expect(microvmSendMock).toHaveBeenCalledTimes(2);
    expect(microvmSendMock.mock.calls[0]?.[0]?.constructor.name).toBe(
      "SuspendMicrovmCommand",
    );
    expect(microvmSendMock.mock.calls[0]?.[0]?.input).toEqual({
      microvmIdentifier: "microvm-1",
    });
    expect(microvmSendMock.mock.calls[1]?.[0]?.constructor.name).toBe(
      "TerminateMicrovmCommand",
    );
    expect(microvmSendMock.mock.calls[1]?.[0]?.input).toEqual({
      microvmIdentifier: "microvm-1",
    });
  });

  it("omits egress network connectors when no connector ARN is configured", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(null, { status: 200 })),
    );
    microvmSendMock.mockImplementation(async (command: { input: unknown }) => {
      if (command.constructor.name === "RunMicrovmCommand") {
        return {
          microvmId: "microvm-1",
          endpoint: "https://microvm.example.com:8443",
          state: "RUNNING",
        };
      }

      if (command.constructor.name === "GetMicrovmCommand") {
        return {
          microvmId: "microvm-1",
          endpoint: "https://microvm.example.com:8443",
          state: "RUNNING",
        };
      }

      if (command.constructor.name === "CreateMicrovmAuthTokenCommand") {
        return { authToken: { "X-aws-proxy-auth": "token-1" } };
      }

      throw new Error(`Unexpected command ${command.constructor.name}`);
    });

    const { createLambdaMicrovmSandboxProvider } =
      await import("./lambdaMicrovm");
    const provider = createLambdaMicrovmSandboxProvider({
      imageIdentifier: "image-1",
      executionRoleArn: "arn:aws:iam::123456789012:role/sandbox",
      region: "us-east-1",
    });

    await provider.ensureSession({ conversationId: "conversation-1" });

    expect(
      microvmSendMock.mock.calls.find(
        ([command]) => command.constructor.name === "RunMicrovmCommand",
      )?.[0]?.input,
    ).not.toHaveProperty("egressNetworkConnectors");
  });

  it("reuses the microvm endpoint and refreshes expired auth tokens", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      const urlString = String(url);
      if (urlString.endsWith("/health")) {
        return new Response(null, { status: 200 });
      }

      return Response.json({ result: { content: "hello" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    microvmSendMock.mockImplementation(async (command: { input: unknown }) => {
      if (command.constructor.name === "RunMicrovmCommand") {
        return {
          microvmId: "microvm-1",
          endpoint: "https://microvm.example.com:8443",
          state: "RUNNING",
        };
      }

      if (command.constructor.name === "GetMicrovmCommand") {
        return {
          microvmId: "microvm-1",
          endpoint: "https://microvm.example.com:8443",
          state: "RUNNING",
        };
      }

      if (command.constructor.name === "CreateMicrovmAuthTokenCommand") {
        const tokenNumber = microvmSendMock.mock.calls.filter(
          ([calledCommand]) =>
            calledCommand.constructor.name === "CreateMicrovmAuthTokenCommand",
        ).length;
        return { authToken: { "X-aws-proxy-auth": `token-${tokenNumber}` } };
      }

      throw new Error(`Unexpected command ${command.constructor.name}`);
    });

    const { createLambdaMicrovmSandboxProvider } =
      await import("./lambdaMicrovm");
    const provider = createLambdaMicrovmSandboxProvider({
      imageIdentifier: "image-1",
      executionRoleArn: "arn:aws:iam::123456789012:role/sandbox",
      egressNetworkConnectorArn:
        "arn:aws:lambda:us-east-1:123456789012:network-connector:deny-all",
      region: "us-east-1",
    });

    const session = await provider.ensureSession({
      conversationId: "conversation-1",
    });

    expect(
      microvmSendMock.mock.calls.find(
        ([command]) => command.constructor.name === "RunMicrovmCommand",
      )?.[0]?.input,
    ).toMatchObject({
      egressNetworkConnectors: [
        "arn:aws:lambda:us-east-1:123456789012:network-connector:deny-all",
      ],
    });

    await session.sandbox.read({ path: "notes.txt" });
    vi.setSystemTime(new Date("2026-01-01T00:28:00Z"));
    await session.sandbox.read({ path: "notes.txt" });
    vi.setSystemTime(new Date("2026-01-01T00:29:01Z"));
    await session.sandbox.read({ path: "notes.txt" });

    expect(
      microvmSendMock.mock.calls.filter(
        ([command]) => command.constructor.name === "GetMicrovmCommand",
      ),
    ).toHaveLength(1);
    expect(
      microvmSendMock.mock.calls.filter(
        ([command]) =>
          command.constructor.name === "CreateMicrovmAuthTokenCommand",
      ),
    ).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({
      headers: { "X-aws-proxy-auth": "token-2" },
    });
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({
      headers: { "X-aws-proxy-auth": "token-2" },
    });
    expect(fetchMock.mock.calls[3]?.[1]).toMatchObject({
      headers: { "X-aws-proxy-auth": "token-3" },
    });
  });

  it("stops reading a sandbox response that exceeds the size limit", async () => {
    microvmSendMock.mockImplementation(async (command: { input: unknown }) =>
      command.constructor.name === "CreateMicrovmAuthTokenCommand"
        ? { authToken: { "X-aws-proxy-auth": "token-1" } }
        : {
            microvmId: "microvm-1",
            endpoint: "https://microvm.example.com:8443",
            state: "RUNNING",
          },
    );

    const { createLambdaMicrovmSandboxProvider, MAX_SANDBOX_RESPONSE_BYTES } =
      await import("./lambdaMicrovm");
    const chunk = new Uint8Array(1024 * 1024).fill(0x20);
    const totalChunks = (2 * MAX_SANDBOX_RESPONSE_BYTES) / chunk.byteLength;
    let sentChunks = 0;
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/health")
        ? new Response(null, { status: 200 })
        : new Response(
            new ReadableStream({
              pull(controller) {
                if (sentChunks === totalChunks) {
                  controller.close();
                  return;
                }
                sentChunks += 1;
                controller.enqueue(chunk);
              },
            }),
          ),
    );

    const provider = createLambdaMicrovmSandboxProvider({
      imageIdentifier: "image-1",
      executionRoleArn: "arn:aws:iam::123456789012:role/sandbox",
      region: "us-east-1",
    });
    const { sandbox } = await provider.ensureSession({
      conversationId: "conversation-1",
    });

    await expect(sandbox.read({ path: "big.txt" })).rejects.toThrow(
      "Sandbox response exceeds",
    );
    expect(sentChunks).toBeLessThan(totalChunks);
  });

  it("replaces a terminal saved session with a new microvm", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(null, { status: 200 })),
    );
    microvmSendMock.mockImplementation(async (command: { input: unknown }) => {
      const input = command.input as { microvmIdentifier?: string };

      if (command.constructor.name === "GetMicrovmCommand") {
        if (input.microvmIdentifier === "old-session") {
          return {
            microvmId: "old-session",
            endpoint: "https://old.example.com:8443",
            state: "TERMINATED",
          };
        }

        return {
          microvmId: input.microvmIdentifier,
          endpoint: "https://microvm.example.com:8443",
          state: "RUNNING",
        };
      }

      if (command.constructor.name === "RunMicrovmCommand") {
        return {
          microvmId: "microvm-2",
          endpoint: "https://microvm.example.com:8443",
          state: "RUNNING",
        };
      }

      if (command.constructor.name === "CreateMicrovmAuthTokenCommand") {
        return { authToken: { "X-aws-proxy-auth": "token-1" } };
      }

      throw new Error(`Unexpected command ${command.constructor.name}`);
    });

    const { createLambdaMicrovmSandboxProvider } =
      await import("./lambdaMicrovm");
    const provider = createLambdaMicrovmSandboxProvider({
      imageIdentifier: "image-1",
      executionRoleArn: "arn:aws:iam::123456789012:role/sandbox",
      region: "us-east-1",
    });

    const session = await provider.ensureSession({
      conversationId: "conversation-1",
      sessionId: "old-session",
    });

    expect(session.sessionId).toBe("microvm-2");
    expect(session.replacementReason).toBe("terminal_state");
    expect(
      microvmSendMock.mock.calls.find(
        ([command]) => command.constructor.name === "ResumeMicrovmCommand",
      ),
    ).toBeUndefined();
  });
});
