export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  ASSETS: Fetcher;
  CHECKOUT_RATE_LIMITER?: RateLimitBinding;
  QUIZ_RATE_LIMITER?: RateLimitBinding;
  CSP_REPORT_RATE_LIMITER?: RateLimitBinding;

  ENVIRONMENT?: string;
  /** Quando "true", troca Content-Security-Policy-Report-Only por Content-Security-Policy (bloqueante). */
  CSP_ENFORCE?: string;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  MILLIONSEND_API_KEY?: string;
  MILLIONSEND_FROM?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  ABACATEPAY_API_KEY?: string;
  ABACATE_WEBHOOK_SECRET?: string;
  ABACATE_WEBHOOK_PUBLIC_KEY?: string;
  ENCRYPTION_KEY?: string;
  /** Taxa mensal (% ao mês) para parcelamento 2x..10x no cartão (tabela Price; default 2.99). */
  CARD_INSTALLMENT_MONTHLY_RATE_PCT?: string;
  META_PIXEL_ID?: string;
  META_CAPI_TOKEN?: string;
  ADMIN_API_SECRET?: string;
  ADMIN_API_TOKEN?: string;
  WOOVI_APP_ID?: string;
  /** Apenas dev/test local: SPKI PEM usada quando WOOVI_APP_ID está vazia. Ignorada em produção. */
  WOOVI_WEBHOOK_PUBLIC_KEY?: string;
  GOOGLE_ADS_TAG_ID?: string;
  GOOGLE_ADS_CONVERSION_LABEL_LEAD?: string;
  GOOGLE_ADS_CONVERSION_LABEL_PRO?: string;
  GOOGLE_ADS_CONVERSION_LABEL_FRONT?: string;
  GOOGLE_ADS_CUSTOMER_ID?: string;
  GOOGLE_ADS_LOGIN_CUSTOMER_ID?: string;
  GOOGLE_ADS_CONVERSION_ACTION?: string;
  GOOGLE_ADS_CONVERSION_ACTION_LEAD_EXPRESS?: string;
  GOOGLE_ADS_CONVERSION_ACTION_PURCHASE_PRO?: string;
  GOOGLE_ADS_CONVERSION_ACTION_PURCHASE_FRONT?: string;
  GOOGLE_ADS_DEVELOPER_TOKEN?: string;
  GOOGLE_ADS_OAUTH_CLIENT_ID?: string;
  GOOGLE_ADS_OAUTH_CLIENT_SECRET?: string;
  GOOGLE_ADS_OAUTH_REFRESH_TOKEN?: string;
}
