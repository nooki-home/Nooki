// Cold Storage (D34): disabled. The origin fails TLS (expired certificate), so no parser and no product
// requests. Probe mode (one robots request plus one page request, nothing written) retests it.
import { disabledAdapter } from "./common.ts";

export const coldStorage = disabledAdapter("cold-storage", "https://coldstorage.com.sg/");
