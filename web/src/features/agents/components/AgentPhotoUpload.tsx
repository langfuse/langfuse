import { type ChangeEvent, type ReactNode, useRef } from "react";
import { ImageUp } from "@langfuse/icons";
import useLocalStorage from "@/src/components/useLocalStorage";

/** Edge of the kept picture: the 56px avatar at 2x. */
const PHOTO_EDGE = 112;

/** A picked image as a small square, cropped around its centre. */
async function toSquare(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = PHOTO_EDGE;
  canvas.height = PHOTO_EDGE;
  canvas
    .getContext("2d")
    ?.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      PHOTO_EDGE,
      PHOTO_EDGE,
    );
  bitmap.close();
  return canvas.toDataURL("image/webp", 0.9);
}

/**
 * The agent's picture as a button: pointing at it shows an upload mark, a click
 * picks a photo to show instead. Review scaffold: the photo is kept in this
 * browser only.
 */
export function AgentPhotoUpload({
  projectId,
  name,
  children,
}: {
  projectId: string;
  name: string;
  /** The agent's own picture, shown until a photo is picked. */
  children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useLocalStorage<string | null>(
    "agents:photo:" + projectId + ":" + name,
    null,
  );
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    // A file the browser cannot read as an image leaves the picture as it was.
    toSquare(file).then(setPhoto, () => undefined);
  };
  return (
    <>
      <button
        type="button"
        aria-label="Upload photo"
        onClick={() => input.current?.click()}
        className="group/photo focus-visible:ring-foreground/40 relative size-14 cursor-pointer overflow-hidden rounded-full focus-visible:ring-2 focus-visible:outline-hidden"
      >
        {photo ? (
          <img src={photo} alt="" className="size-full object-cover" />
        ) : (
          children
        )}
        <span
          aria-hidden
          className="bg-foreground/60 text-background absolute inset-0 hidden items-center justify-center group-hover/photo:flex group-focus-visible/photo:flex"
        >
          <ImageUp size="lg" color="inherit" />
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={pick}
      />
    </>
  );
}
