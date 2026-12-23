import CardPage from "../../../library/[id]/page";
import { ProductPop } from "./pop";

/**
 * A product opened from inside the app comes up as a big scrollable pop-up over the page she was on
 * (founder, 23 Dec 2026). The same address opened directly, or reloaded, is the full page.
 */
export default function ProductPopPage(props: Parameters<typeof CardPage>[0]) {
  return (
    <ProductPop>
      <CardPage {...props} />
    </ProductPop>
  );
}
