import { useSearchParams } from "react-router-dom";
import { RepairCaptureForm } from "../app/RepairCaptureForm";

/**
 * Full-page /capture route rendered inside <AppLayout>, sharing the exact same
 * frosted glass cards, header, ambient background, bottom dock, and AI button
 * as every other workspace screen.
 */
export function RepairCapturePage() {
  const [searchParams] = useSearchParams();
  const repairId = searchParams.get("id") ?? undefined;
  const customerId = searchParams.get("customer") ?? undefined;
  const customerName = searchParams.get("name") ?? undefined;

  return (
    <RepairCaptureForm
      key={`${repairId ?? "new"}:${customerId ?? ""}`}
      repairId={repairId}
      customerId={customerId}
      customerName={customerName}
    />
  );
}
