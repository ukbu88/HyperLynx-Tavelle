import { accessRoutes } from "./routes/access.js";
import { billingRoutes } from "./routes/billing.js";
import { customerPortalRoutes } from "./routes/customer.js";
import { fileRoutes } from "./routes/files.js";
import { journeyRoutes } from "./routes/journey.js";
import { messageRoutes } from "./routes/messages.js";
import { onboardingRoutes } from "./routes/onboarding.js";
import { publicQuoteRoutes } from "./routes/public.js";
import { createPortalRouter } from "./routes/shared.js";
import { signoffRoutes } from "./routes/signoffs.js";

export const portalRoutes = createPortalRouter();

portalRoutes.route("/", accessRoutes);
portalRoutes.route("/", onboardingRoutes);
portalRoutes.route("/", fileRoutes);
portalRoutes.route("/", signoffRoutes);
portalRoutes.route("/", messageRoutes);
portalRoutes.route("/", journeyRoutes);
portalRoutes.route("/", billingRoutes);
portalRoutes.route("/", customerPortalRoutes);
portalRoutes.route("/", publicQuoteRoutes);
