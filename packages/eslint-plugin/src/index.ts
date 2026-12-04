import { default as noTailwindOverflowScroll } from "./rules/no-tailwind-overflow-scroll.js";
import { default as componentFileStructure } from "./rules/component-file-structure.js";
import { default as noArbitraryColors } from "./rules/no-arbitrary-colors.js";
import { default as noAbstractedOverlayTrigger } from "./rules/no-abstracted-overlay-trigger.js";
import { default as noDeprecatedBullmqRepeat } from "./rules/no-deprecated-bullmq-repeat.js";
import { default as noDirectEventBucketStorage } from "./rules/no-direct-event-bucket-storage.js";
import { default as noEmptyChildrenRenderProp } from "./rules/no-empty-children-render-prop.js";
import { default as noGatewaySpendRedisKey } from "./rules/no-gateway-spend-redis-key.js";
import { default as noInSourceVitest } from "./rules/no-in-source-vitest.js";
import { default as noMathRandom } from "./rules/no-math-random.js";
import { default as noRestrictedPrismaWrites } from "./rules/no-restricted-prisma-writes.js";
import { default as noRestrictedClickhouseImports } from "./rules/no-restricted-clickhouse-imports.js";
import { default as noExoticOperators } from "./rules/no-exotic-operators.js";
import { default as noUnescapedPrismaLikePattern } from "./rules/no-unescaped-prisma-like-pattern.js";
import { default as noMarginOnRootElements } from "./rules/no-margin-on-root-elements.js";
import { default as noNullRender } from "./rules/no-null-render.js";
import { default as noLengthAsBoolean } from "./rules/no-length-as-boolean.js";
import { default as noLetAssignInReact } from "./rules/no-let-assign-in-react.js";
import { default as noLocationNavigation } from "./rules/no-location-navigation.js";
import { default as noNodeSlotProps } from "./rules/no-node-slot-props.js";
import { default as noOverlayZindex } from "./rules/no-overlay-zindex.js";
import { default as noRawFontWeight } from "./rules/no-raw-font-weight.js";
import { default as requireTitleWithTruncate } from "./rules/require-title-with-truncate.js";
import { default as noStyleProps } from "./rules/no-style-props.js";
import { default as noSwitchStatements } from "./rules/no-switch-statements.js";
import { default as noUnnecessaryCn } from "./rules/no-unnecessary-cn.js";
import { default as storybookPlayRequiresTestName } from "./rules/storybook-play-requires-test-name.js";
import { default as preferStoriesOverClientTests } from "./rules/prefer-stories-over-client-tests.js";
import { default as storybookPlayNoImplementationDetailAssertions } from "./rules/storybook-play-no-implementation-detail-assertions.js";

import noInternalBarrelFiles from "./rules/no-internal-barrel-files.js";
import exportRules from "./rules/export-rules.js";
import noComputedImports from "./rules/no-computed-imports.js";
import noImpureBrowserApis from "./rules/no-impure-browser-apis.js";

const plugin = {
  rules: {
    "no-computed-imports": noComputedImports,
    "no-impure-browser-apis": noImpureBrowserApis,
    "no-internal-barrel-files": noInternalBarrelFiles,
    "export-rules": exportRules,
    "component-file-structure": componentFileStructure,
    "no-abstracted-overlay-trigger": noAbstractedOverlayTrigger,
    "no-deprecated-bullmq-repeat": noDeprecatedBullmqRepeat,
    "no-direct-event-bucket-storage": noDirectEventBucketStorage,
    "no-empty-children-render-prop": noEmptyChildrenRenderProp,
    "no-gateway-spend-redis-key": noGatewaySpendRedisKey,
    "no-arbitrary-colors": noArbitraryColors,
    "no-exotic-operators": noExoticOperators,
    "no-in-source-vitest": noInSourceVitest,
    "no-math-random": noMathRandom,
    "storybook-play-no-implementation-detail-assertions":
      storybookPlayNoImplementationDetailAssertions,
    "no-margin-on-root-elements": noMarginOnRootElements,
    "no-null-render": noNullRender,
    "no-length-as-boolean": noLengthAsBoolean,
    "no-let-assign-in-react": noLetAssignInReact,
    "no-location-navigation": noLocationNavigation,
    "no-node-slot-props": noNodeSlotProps,
    "no-overlay-zindex": noOverlayZindex,
    "no-restricted-prisma-writes": noRestrictedPrismaWrites,
    "no-restricted-clickhouse-imports": noRestrictedClickhouseImports,
    "no-raw-font-weight": noRawFontWeight,
    "no-style-props": noStyleProps,
    "no-switch-statements": noSwitchStatements,
    "no-tailwind-overflow-scroll": noTailwindOverflowScroll,
    "no-unescaped-prisma-like-pattern": noUnescapedPrismaLikePattern,
    "no-unnecessary-cn": noUnnecessaryCn,
    "prefer-stories-over-client-tests": preferStoriesOverClientTests,
    "require-title-with-truncate": requireTitleWithTruncate,
    "storybook-play-requires-test-name": storybookPlayRequiresTestName,
  },
};

export default plugin;
