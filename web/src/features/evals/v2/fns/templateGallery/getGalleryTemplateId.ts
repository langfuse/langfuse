import type { GalleryTemplate } from "@/src/features/evals/v2/types/templateGallery";

export function getGalleryTemplateId(template: GalleryTemplate) {
  return template.source === "managed" ? template.key : template.id;
}
