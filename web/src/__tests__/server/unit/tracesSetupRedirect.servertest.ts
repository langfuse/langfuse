import { type GetServerSidePropsContext } from "next";
import { getServerSideProps } from "@/src/pages/project/[projectId]/traces/setup";

const makeCtx = (resolvedUrl: string): GetServerSidePropsContext =>
  ({
    params: { projectId: "project-1" },
    query: {},
    req: {},
    res: {},
    resolvedUrl,
  }) as unknown as GetServerSidePropsContext;

describe("the old tracing setup address", () => {
  it("redirects to Traces, leaving the base path to Next", async () => {
    await expect(
      getServerSideProps(makeCtx("/project/project-1/traces/setup")),
    ).resolves.toEqual({
      redirect: { destination: "/project/project-1/traces", permanent: false },
    });
  });

  it("keeps the query string", async () => {
    await expect(
      getServerSideProps(
        makeCtx("/project/project-1/traces/setup?utm_source=docs"),
      ),
    ).resolves.toEqual({
      redirect: {
        destination: "/project/project-1/traces?utm_source=docs",
        permanent: false,
      },
    });
  });
});
