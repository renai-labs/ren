const state = { heading: "Your cart", names: ["Canvas tote", "Blue mug", "Desk lamp"] }
const activations: Array<string> = []
const row = (name: string) =>
  `<li><h3>${name}</h3><p>$34</p><button type="button" class="remove"><svg width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="9"></circle></svg>Remove</button></li>`

const root = document.querySelector("#root")
const render = () => {
  if (!root) return
  root.innerHTML = `
    <h1>${state.heading}</h1>
    <ul aria-label="Cart">${state.names.map(row).join("")}</ul>
    <form>
      <label>Card number <input name="card" value="4242-SECRET" /></label>
      <label>Password <input type="password" value="hunter2-SECRET" /></label>
      <textarea aria-label="Note">note-SECRET</textarea>
      <div contenteditable="true" aria-label="Gift message"><p>gift-SECRET</p></div>
      <button data-testid="checkout">Check out</button>
    </form>
    <div class="panel"><p>Delivery</p><p>Returns</p></div>
    <a href="/orders?token=url-SECRET#hash-SECRET">Orders</a>`
}

document.addEventListener("submit", (event) => {
  event.preventDefault()
  activations.push("submit")
})
for (const type of ["pointerdown", "mousedown", "mouseup", "click", "touchstart", "keydown"]) {
  window.addEventListener(type, () => activations.push(type), true)
}
Object.assign(window, {
  shop: {
    activations,
    rename: (heading: string) => {
      state.heading = heading
      const text = document.querySelector("h1")?.firstChild
      if (text) text.nodeValue = heading
    },
    setNames: (names: Array<string>) => {
      state.names = names
      render()
    },
    replace: render,
  },
})
render()
