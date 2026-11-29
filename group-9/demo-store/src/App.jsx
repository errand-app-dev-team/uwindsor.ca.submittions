import { useState } from "react";
import { STORE } from "../shared/catalog.js";
import Checkout from "./pages/Checkout.jsx";
import OrderConfirmation from "./pages/OrderConfirmation.jsx";
import Settings from "./pages/Settings.jsx";
import Shop from "./pages/Shop.jsx";

// A tiny shop with four screens. No router: `page` says which one is showing.
export default function App() {
  const [page, setPage] = useState("shop");
  const [cart, setCart] = useState({}); // { productId: quantity }
  const [order, setOrder] = useState(null); // the booked delivery, shown on the confirmation page

  const itemCount = Object.values(cart).reduce((sum, qty) => sum + qty, 0);

  function addToCart(productId) {
    setCart((current) => ({ ...current, [productId]: (current[productId] || 0) + 1 }));
  }

  function changeQuantity(productId, quantity) {
    setCart((current) => {
      const next = { ...current };
      if (quantity <= 0) delete next[productId];
      else next[productId] = quantity;
      return next;
    });
  }

  function orderPlaced(booked) {
    setOrder(booked);
    setCart({});
    setPage("confirmation");
  }

  return (
    <div className="shell">
      <header className="top">
        <button type="button" className="brand" onClick={() => setPage("shop")}>
          <span aria-hidden="true">🌿</span> {STORE.name}
        </button>
        <nav>
          <button type="button" className={page === "shop" ? "on" : ""} onClick={() => setPage("shop")}>
            Shop
          </button>
          <button type="button" className={page === "checkout" ? "on" : ""} onClick={() => setPage("checkout")}>
            Cart {itemCount > 0 && <span className="count">{itemCount}</span>}
          </button>
          <button type="button" className={page === "settings" ? "on" : ""} onClick={() => setPage("settings")}>
            Profile
          </button>
        </nav>
      </header>

      <main>
        {page === "shop" && <Shop cart={cart} onAdd={addToCart} onCheckout={() => setPage("checkout")} />}
        {page === "checkout" && (
          <Checkout cart={cart} onQuantity={changeQuantity} onPlaced={orderPlaced} onSettings={() => setPage("settings")} />
        )}
        {page === "confirmation" && order && <OrderConfirmation order={order} onShop={() => setPage("shop")} />}
        {page === "settings" && <Settings />}
      </main>

      <footer className="foot">Demo store for testing the Aerrand Developer API. Nothing here is for sale.</footer>
    </div>
  );
}
