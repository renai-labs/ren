import { useState } from "react"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"

const activations: Array<string> = []
const slots = [0, 1, 2]

export function CartRow(props: { readonly name: string }) {
  return (
    <li>
      <h3>{props.name}</h3>
      <p>$34</p>
      <button type="button" className="remove" onClick={() => activations.push("remove")}>
        <svg width="20" height="20" aria-hidden="true">
          <circle cx="10" cy="10" r="9" />
        </svg>
        Remove
      </button>
    </li>
  )
}

export function Shop() {
  const [heading, setHeading] = useState("Your cart")
  const [names, setNames] = useState<ReadonlyArray<string>>(["Canvas tote", "Blue mug", "Desk lamp"])
  const [generation, setGeneration] = useState(0)
  Object.assign(window, {
    shop: {
      activations,
      rename: (next: string) => flushSync(() => setHeading(next)),
      setNames: (next: ReadonlyArray<string>) => flushSync(() => setNames(next)),
      replace: () => flushSync(() => setGeneration((previous) => previous + 1)),
    },
  })
  return (
    <div key={generation}>
      <h1>{heading}</h1>
      <ul aria-label="Cart">
        {slots.slice(0, names.length).map((slot) => (
          <CartRow key={slot} name={names[slot] ?? ""} />
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          activations.push("submit")
        }}
      >
        <label>
          Card number <input name="card" defaultValue="4242-SECRET" />
        </label>
        <label>
          Password <input type="password" defaultValue="hunter2-SECRET" />
        </label>
        <textarea aria-label="Note" defaultValue="note-SECRET" />
        <div contentEditable suppressContentEditableWarning aria-label="Gift message">
          <p>gift-SECRET</p>
        </div>
        <button type="submit" data-testid="checkout">
          Check out
        </button>
      </form>
      <div className="panel">
        <p>Delivery</p>
        <p>Returns</p>
      </div>
      <a href="/orders?token=url-SECRET#hash-SECRET">Orders</a>
    </div>
  )
}

for (const type of ["pointerdown", "mousedown", "mouseup", "click", "touchstart", "keydown"]) {
  window.addEventListener(type, () => activations.push(type), true)
}
const root = document.querySelector("#root")
if (root) createRoot(root).render(<Shop />)
