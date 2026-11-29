import { PRODUCTS } from "../../shared/catalog.js";
import { money } from "../api.js";

export default function Shop({ cart, onAdd, onCheckout }) {
  const itemCount = Object.values(cart).reduce((sum, qty) => sum + qty, 0);

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Shop</h1>
          <p className="muted">Home goods, delivered across Windsor by Aerrand.</p>
        </div>
        {itemCount > 0 && (
          <button type="button" className="btn primary" onClick={onCheckout}>
            Go to cart ({itemCount})
          </button>
        )}
      </div>

      <div className="products">
        {PRODUCTS.map((product) => (
          <article key={product.id} className="product">
            <div className="product-art" aria-hidden="true">
              {product.emoji}
            </div>
            <h2>{product.name}</h2>
            <p className="muted">Ships as a {product.size} parcel</p>
            <div className="product-foot">
              <strong>{money(product.price)}</strong>
              <button type="button" className="btn" onClick={() => onAdd(product.id)}>
                {cart[product.id] ? `Add another (${cart[product.id]})` : "Add to cart"}
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
