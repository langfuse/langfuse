import { type MouseEvent, type ReactNode } from "react";

type LinkClicksProps = {
  /** Called with the clicked link's position among the links inside, from 0. */
  onLinkClick: (index: number) => void;
  children: ReactNode;
};

/** Reports clicks on the links inside without changing them or the layout. */
export function LinkClicks({ onLinkClick, children }: LinkClicksProps) {
  const handleClick = (event: MouseEvent<HTMLSpanElement>) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest("a");
    if (!link) return;
    const links = Array.from(event.currentTarget.querySelectorAll("a"));
    onLinkClick(links.indexOf(link));
  };
  return (
    <span className="contents" onClickCapture={handleClick}>
      {children}
    </span>
  );
}
