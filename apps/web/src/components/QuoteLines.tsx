import { formatAud, type QuoteView } from "@tavelle/contracts";
import { quoteDay } from "../lib/dates";

/** A quote's lines and what they add up to. Shared across CRM, Portal, and public quotes. */
export function QuoteLines({ quote }: { quote: QuoteView }) {
  return (
    <div className="quote">
      <table className="quote__table">
        <caption className="visually-hidden">What this quote covers</caption>
        <tbody>
          {quote.items.map((item, i) => (
            <tr key={i}>
              <th scope="row">{item.description}</th>
              <td className="num">{formatAud(item.amountCents)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          {!quote.gstIncluded && (
            <>
              <tr className="quote__sub">
                <th scope="row">Subtotal</th>
                <td className="num">{formatAud(quote.subtotalCents)}</td>
              </tr>
              <tr className="quote__sub">
                <th scope="row">GST</th>
                <td className="num">{formatAud(quote.gstCents)}</td>
              </tr>
            </>
          )}
          <tr className="quote__total">
            <th scope="row">Total</th>
            <td className="num">{formatAud(quote.totalCents)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="quote__note">
        {quote.gstIncluded ? `Includes ${formatAud(quote.gstCents)} GST.` : "GST is added to the prices above."}
        {quote.validUntil &&
          (quote.expired
            ? ` This quote ran out on ${quoteDay(quote.validUntil)}.`
            : ` Valid until ${quoteDay(quote.validUntil)}.`)}
      </p>
    </div>
  );
}
