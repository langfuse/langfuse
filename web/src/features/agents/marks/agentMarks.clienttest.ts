import { identityOfAgent } from "./agentMarks";

describe("identityOfAgent", () => {
  // A name keeps its mark and colour for good; these values must not move.
  it("gives a name the same mark and colour every time", () => {
    expect(identityOfAgent("Knowledge search")).toEqual({ mark: 5, color: 5 });
    expect(identityOfAgent("Chain only")).toEqual({ mark: 4, color: 2 });
    expect(identityOfAgent("Unsupported producer")).toEqual({
      mark: 2,
      color: 7,
    });
  });
});
