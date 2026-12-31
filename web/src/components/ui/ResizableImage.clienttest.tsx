import { render, screen } from "@testing-library/react";
import { ResizableImage } from "./ResizableImage";

vi.mock("next-auth/react", () => ({
  useSession: () => ({ status: "authenticated", data: { user: { id: "u1" } } }),
}));

vi.mock("@/src/env.mjs", () => ({
  env: { NEXT_PUBLIC_BASE_PATH: "/lf" },
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    utilities: {
      validateImgUrl: {
        useQuery: () => ({ isLoading: false, data: { isValid: true } }),
      },
    },
  },
}));

describe("ResizableImage user-content hrefs", () => {
  it("prefixes root-relative hrefs with the base path and leaves absolute URLs with repeated slashes untouched", () => {
    const { rerender } = render(<ResizableImage src="/api/media/photo.png" />);

    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/lf/api/media/photo.png",
    );

    const absoluteWithSlashes = "https://cdn.example.com/media//photo.png";
    rerender(<ResizableImage src={absoluteWithSlashes} />);

    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      absoluteWithSlashes,
    );
  });
});
