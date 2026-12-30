import {
  EVALUATOR_GALLERY_ALL_SECTION_KEY,
  EVALUATOR_GALLERY_RECOMMENDED_SECTION_KEY,
} from "@/src/features/evals/v2/constants/evaluatorGallery";
import type {
  GalleryNavigationItem,
  GallerySection,
} from "@/src/features/evals/v2/types/templateGallery";

export function gallerySidebarItems(
  navigationItems: GalleryNavigationItem[],
  sections: GallerySection[],
): GalleryNavigationItem[] {
  const categoryItems = navigationItems.filter(
    (item) => item.key !== EVALUATOR_GALLERY_RECOMMENDED_SECTION_KEY,
  );
  if (categoryItems.length === 0) {
    return [];
  }

  const allCount = sections
    .filter(
      (section) => section.key !== EVALUATOR_GALLERY_RECOMMENDED_SECTION_KEY,
    )
    .reduce(
      (sum, section) => sum + (section.totalCount ?? section.templates.length),
      0,
    );

  return [
    {
      key: EVALUATOR_GALLERY_ALL_SECTION_KEY,
      label: "All",
      count: allCount,
    },
    ...categoryItems,
  ];
}
