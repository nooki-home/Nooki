// Giant Singapore (D34, D43): disabled. Its online shop giantonline.com.sg was unreachable on 2 Jan 2027, so no
// parser and no product requests. Probe mode (one robots request plus one page request, nothing written) retests it.
import { disabledAdapter } from "./common.ts";

export const GIANT_REASON = "online shop giantonline.com.sg unreachable on 2 Jan 2027; retest with probe";

export const giant = disabledAdapter("giant", "https://giant.sg/", GIANT_REASON);
