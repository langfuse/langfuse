export type VirtualModelHeaderDraftRow = {
  id: string;
  name: string;
  value: string;
};

export type VirtualModelConfigDraft = {
  defaultParamsText: string;
  overrideParamsText: string;
  dropParamsText: string;
  timeoutMsText: string;
  ttftTimeoutMsText: string;
  retriesText: string;
  fallbackStatusCodesText: string;
  setHeaders: VirtualModelHeaderDraftRow[];
  removeHeadersText: string;
  forwardHeadersText: string;
};

export function emptyVirtualModelConfigDraft(): VirtualModelConfigDraft {
  return {
    defaultParamsText: "",
    overrideParamsText: "",
    dropParamsText: "",
    timeoutMsText: "",
    ttftTimeoutMsText: "",
    retriesText: "",
    fallbackStatusCodesText: "",
    setHeaders: [],
    removeHeadersText: "",
    forwardHeadersText: "",
  };
}
