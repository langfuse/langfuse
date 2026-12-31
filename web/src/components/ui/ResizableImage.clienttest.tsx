import { render, screen } from "@testing-library/react";
import { type ReactNode } from "react";
import { ResizableImage } from "./ResizableImage";

const NextLinkMock = vi.hoisted(() =>
  vi.fn(
    ({
      href,
      children,
      ...props
    }: {
      href: string;
      children: ReactNode;
      className?: string;
      title?: string;
      target?: string;
      rel?: string;
    }) => (
      <a href={href} {...props}>
        {children}
      </a>
    ),
  ),
);

vi.mock("next/link", () => ({
  default: NextLinkMock,
}));

vi.mock("next-auth/react", () => ({
  useSession: () => ({ status: "authenticated", data: { user: { id: "u1" } } }),
}));

vi.mock("next/router", () => ({
  useRouter: () => ({
    pathname: "/project/[projectId]/traces",
    asPath: "/project/p1/traces",
    query: { projectId: "p1" },
    push: vi.fn(),
    prefetch: vi.fn(),
  }),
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
  // Collapsed image chips in traces I/O open the source URL in a new tab.
  // Next.js <Link> runs router href validation and logs "Invalid href" for
  // the repeated slashes common in user-content image paths. A native <a>
  // does not.
  it("does not pass a URL with repeated slashes through next/link", () => {
    const src = "https://cdn.example.com/media//photo.png";

    render(<ResizableImage src={src} />);

    expect(NextLinkMock).not.toHaveBeenCalled();
    const anchor = screen.getByRole("link");
    expect(anchor).toHaveAttribute("href", src);
    expect(anchor).toHaveAttribute("target", "_blank");
    expect(anchor).toHaveAttribute("rel", "noopener noreferrer");
  });
});
