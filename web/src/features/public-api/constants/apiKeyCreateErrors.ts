export const FUTURE_EXPIRATION_ERROR =
  "Expiration date must be in the future. Choose a later date.";

export type ApiKeyCreateErrors = {
  expirationError: string | null;
  nameError: string | null;
  formError: string | null;
};

export const EMPTY_API_KEY_CREATE_ERRORS: ApiKeyCreateErrors = {
  expirationError: null,
  nameError: null,
  formError: null,
};
