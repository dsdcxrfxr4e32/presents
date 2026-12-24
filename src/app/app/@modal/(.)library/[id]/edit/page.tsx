import EditCardPage from "../../../../library/[id]/edit/page";
import { ProductPop } from "../pop";

/** Edit product, over the page she was on, as one narrow and tall window (founder, 24 Dec 2026). Opened directly it is a page. */
export default function EditPopPage(props: Parameters<typeof EditCardPage>[0]) {
  return (
    <ProductPop edit>
      <EditCardPage {...props} />
    </ProductPop>
  );
}
