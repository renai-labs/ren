import { stageUrl, type ControlMeta, type ControlValue, type Size, type StoryMeta } from "../protocol.js"
import {
  mainFrame,
  paramsOf,
  setReview,
  setValue,
  setView,
  useGeometry,
  useHealth,
  useReviews,
  useSelected,
  useView,
  valuesOf,
  type View,
} from "./store.js"

const groupOrder = ["Props", "State", "Data", "Account", "Feature", "Content", "Quantity"]
const listed = new Set(["State", "Data", "Account", "Feature"])

function Section(props: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="wb-section">
      <h3>
        {props.title}
        {props.aside}
      </h3>
      {props.children}
    </section>
  )
}

function Chips<Value extends string | number>(props: {
  label: string
  value: Value | undefined
  options: ReadonlyArray<{ value: Value; label: string; note?: string }>
  onChange: (value: Value) => void
}) {
  return (
    <div className="wb-chips" role="group" aria-label={props.label}>
      {props.options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          aria-pressed={option.value === props.value}
          title={option.note}
          data-note={option.note ? "" : undefined}
          onClick={() => props.onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

function Row(props: {
  label: string
  changed?: boolean
  onReset?: () => void
  children: React.ReactNode
  stack?: boolean
}) {
  return (
    <div className="wb-row" data-stack={props.stack || undefined}>
      <span className="wb-row-label">
        {props.label}
        {props.changed && props.onReset ? (
          <button
            type="button"
            className="wb-reset"
            title="Back to the default"
            aria-label={`Reset ${props.label}`}
            onClick={props.onReset}
          >
            ↺
          </button>
        ) : null}
      </span>
      {props.children}
    </div>
  )
}

function Control(props: { name: string; meta: ControlMeta; value: ControlValue; grouped: boolean }) {
  const { name, meta, value } = props
  const change = (next: ControlValue) => setValue(name, next, meta)
  const changed = value !== meta.value
  const reset = () => change(meta.value)
  if (meta.type === "boolean")
    return (
      <Row label={meta.label} changed={changed} onReset={reset}>
        <button
          type="button"
          role="switch"
          aria-checked={value === true}
          aria-label={meta.label}
          className="wb-switch"
          onClick={() => change(value !== true)}
        />
      </Row>
    )
  if (meta.type === "select") {
    const options = meta.options ?? []
    const note = options.find((option) => option.value === value)?.note
    if (props.grouped)
      return (
        <div className="wb-states" role="radiogroup" aria-label={meta.label}>
          {meta.label === meta.group ? null : <span className="wb-row-label">{meta.label}</span>}
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={option.value === value}
              onClick={() => change(option.value)}
            >
              <span>{option.label}</span>
              {option.note ? <i className="wb-dot" data-tone="warn" title={option.note} /> : null}
            </button>
          ))}
          {note ? <p className="wb-note-text">{note}</p> : null}
        </div>
      )
    return (
      <Row label={meta.label} changed={changed} onReset={reset} stack={options.length > 2}>
        {options.length > 9 ? (
          <select aria-label={meta.label} value={String(value)} onChange={(event) => change(event.target.value)}>
            {options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        ) : (
          <Chips label={meta.label} value={String(value)} options={options} onChange={change} />
        )}
        {note ? <p className="wb-note-text">{note}</p> : null}
      </Row>
    )
  }
  if (meta.type === "number")
    return (
      <Row label={meta.label} changed={changed} onReset={reset} stack={meta.presets !== undefined}>
        <input
          type="number"
          aria-label={meta.label}
          value={Number(value)}
          min={meta.min}
          max={meta.max}
          step={meta.step}
          onChange={(event) => change(Number(event.target.value))}
        />
        {meta.presets ? (
          <Chips
            label={`${meta.label} presets`}
            value={Number(value)}
            options={meta.presets.map((preset) => ({ value: Number(preset.value), label: preset.label }))}
            onChange={change}
          />
        ) : null}
      </Row>
    )
  return (
    <Row label={meta.label} changed={changed} onReset={reset} stack>
      <textarea
        aria-label={meta.label}
        rows={meta.multiline ? 4 : 2}
        value={String(value)}
        onChange={(event) => change(event.target.value)}
      />
      {meta.presets ? (
        <Chips
          label={`${meta.label} presets`}
          value={String(value)}
          options={meta.presets.map((preset) => ({ value: String(preset.value), label: preset.label }))}
          onChange={change}
        />
      ) : null}
    </Row>
  )
}

function Collapse() {
  return (
    <button
      type="button"
      className="wb-collapse"
      aria-label="Collapse the control panel"
      title="Collapse the control panel"
      onClick={() => setView({ panel: false })}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m6 4 4 4-4 4" />
        <path d="M13 3v10" />
      </svg>
    </button>
  )
}

const devices = [
  { label: "Desktop", width: 1440, height: 900 },
  { label: "Laptop", width: 1280, height: 800 },
  { label: "Tablet", width: 1024, height: 768 },
  { label: "Phone", width: 390, height: 844 },
]

function SizeField(props: {
  label: string
  value: Size
  measured: number | undefined
  hug: boolean
  onChange: (value: Size | undefined) => void
}) {
  return (
    <label className="wb-size-field">
      <span>{props.label}</span>
      <input
        type="number"
        min={16}
        value={props.value === "hug" ? "" : props.value}
        placeholder={props.measured === undefined ? "Hug" : `Hug ${Math.round(props.measured)}`}
        onChange={(event) =>
          props.onChange(
            event.target.value === "" ? (props.hug ? undefined : "hug") : Math.max(16, Number(event.target.value)),
          )
        }
      />
    </label>
  )
}

function Layout(props: { story: StoryMeta; view: View }) {
  const { story, view } = props
  const rect = useGeometry().rect
  const component = story.kind === "component"
  const width = view.width ?? story.width
  const height = view.height ?? story.height
  return (
    <Section
      title={component ? "Size" : "Viewport"}
      aside={
        view.width !== undefined || view.height !== undefined ? (
          <button
            type="button"
            className="wb-reset"
            title="Back to the default size"
            onClick={() => setView({ width: undefined, height: undefined })}
          >
            ↺
          </button>
        ) : null
      }
    >
      <div className="wb-size-fields">
        <SizeField
          label="W"
          value={width}
          measured={rect?.width}
          hug={story.width === "hug"}
          onChange={(next) => setView({ width: next })}
        />
        <SizeField
          label="H"
          value={height}
          measured={rect?.height}
          hug={story.height === "hug"}
          onChange={(next) => setView({ height: next })}
        />
      </div>
      {component ? (
        <>
          <Chips
            label="Width"
            value={width === "hug" ? "hug" : String(width)}
            options={[
              { value: "hug", label: "Hug" },
              { value: "200", label: "200" },
              { value: "320", label: "320" },
              { value: "480", label: "480" },
              { value: "768", label: "768" },
              { value: "1200", label: "1200" },
            ]}
            onChange={(next) =>
              setView({ width: next === "hug" ? (story.width === "hug" ? undefined : "hug") : Number(next) })
            }
          />
          <Row label="Squeezed by a sibling">
            <button
              type="button"
              role="switch"
              aria-checked={view.squeeze}
              aria-label="Squeezed by a sibling"
              className="wb-switch"
              onClick={() =>
                setView({ squeeze: !view.squeeze, ...(view.squeeze || width !== "hug" ? {} : { width: 480 }) })
              }
            />
          </Row>
        </>
      ) : (
        <Chips
          label="Device"
          value={`${width}x${height}`}
          options={devices.map((device) => ({ value: `${device.width}x${device.height}`, label: device.label }))}
          onChange={(next) => {
            const [nextWidth, nextHeight] = next.split("x").map(Number)
            setView({
              width: nextWidth === story.width ? undefined : nextWidth,
              height: nextHeight === story.height ? undefined : nextHeight,
            })
          }}
        />
      )}
    </Section>
  )
}

function Appearance(props: { view: View }) {
  const view = props.view
  return (
    <Section title="Appearance">
      <Row label="Theme">
        <Chips
          label="Theme"
          value={view.theme}
          options={[
            { value: "dark", label: "Dark" },
            { value: "light", label: "Light" },
          ]}
          onChange={(theme) => setView({ theme })}
        />
      </Row>
      <Row label="Interface size" stack>
        <Chips
          label="Interface size"
          value={view.uiSize}
          options={[
            { value: 0, label: "Default" },
            { value: 15, label: "Small" },
            { value: 17, label: "Large" },
            { value: 18, label: "Larger" },
          ]}
          onChange={(uiSize) => setView({ uiSize })}
        />
      </Row>
    </Section>
  )
}

export function Panel(props: { story: StoryMeta; onReload: () => void }) {
  const view = useView()
  const selected = useSelected()
  const health = useHealth()
  const geometry = useGeometry()
  const review = useReviews()[props.story.id]
  const story = props.story
  if (!selected)
    return (
      <aside className="wb-panel" aria-label="Controls">
        <header className="wb-panel-head">
          <Collapse />
          <span className="wb-eyebrow">Canvas</span>
          <strong>Nothing selected</strong>
          <p>
            Click {story.kind === "component" ? `the ${story.title.toLowerCase()}` : "the frame"} on the canvas to
            change its props, state and data here.
          </p>
        </header>
        <Appearance view={view} />
      </aside>
    )
  const values = valuesOf(story, view.values)
  const entries = Object.entries(story.controls).filter(([, meta]) =>
    Object.entries(meta.when ?? {}).every(([key, wanted]) => wanted.includes(values[key] as ControlValue)),
  )
  const groups = [...new Set([...groupOrder, ...entries.map(([, meta]) => meta.group)])].filter((group) =>
    entries.some(([, meta]) => meta.group === group),
  )
  const dirty =
    Object.keys(view.values).length > 0 ||
    view.force !== "" ||
    view.width !== undefined ||
    view.height !== undefined ||
    view.squeeze
  const activePreset = story.presets.find(
    (preset) =>
      JSON.stringify(preset.values) === JSON.stringify(view.values) &&
      preset.width === view.width &&
      preset.height === view.height,
  )
  const url = stageUrl(paramsOf(story, view, "tab"))
  const missing = health.requests.filter((request) => request.served === "missing")
  const mark = (verdict: "ok" | "issue", note = review?.note ?? "") =>
    setReview(story.id, { verdict, note, at: new Date().toISOString(), link: window.location.href })
  return (
    <aside className="wb-panel" aria-label="Controls">
      <header className="wb-panel-head">
        <Collapse />
        <span className="wb-eyebrow">{story.section}</span>
        <strong>{story.title}</strong>
        {story.description ? <p>{story.description}</p> : null}
        <ul className="wb-sources">
          {story.source.map((file) => (
            <li key={file}>
              <button type="button" title="Copy the path" onClick={() => void navigator.clipboard.writeText(file)}>
                {file.replace("packages/", "")}
              </button>
            </li>
          ))}
        </ul>
      </header>

      {story.presets.length > 0 || dirty ? (
        <Section title="Presets">
          <div className="wb-chips">
            <button
              type="button"
              aria-pressed={!dirty}
              onClick={() => setView({ values: {}, force: "", width: undefined, height: undefined, squeeze: false })}
            >
              Default
            </button>
            {story.presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                aria-pressed={preset === activePreset}
                title={preset.note}
                data-note={preset.note ? "" : undefined}
                onClick={() =>
                  setView({
                    values: preset.values,
                    force: "",
                    squeeze: false,
                    width: preset.width,
                    height: preset.height,
                  })
                }
              >
                {preset.label}
              </button>
            ))}
          </div>
          {activePreset?.note ? <p className="wb-note-text">{activePreset.note}</p> : null}
        </Section>
      ) : null}

      {groups.map((group) => (
        <Section key={group} title={group}>
          {entries
            .filter(([, meta]) => meta.group === group)
            .map(([name, meta]) => (
              <Control
                key={name}
                name={name}
                meta={meta}
                value={values[name] ?? meta.value}
                grouped={listed.has(group)}
              />
            ))}
        </Section>
      ))}

      <Section title="Interaction">
        <Chips
          label="Forced interaction state"
          value={view.force}
          options={[
            { value: "", label: "None" },
            { value: "hover", label: "Hover" },
            { value: "focus", label: "Focus" },
            { value: "active", label: "Pressed" },
          ]}
          onChange={(force) => setView({ force })}
        />
      </Section>

      <Layout story={story} view={view} />
      <Appearance view={view} />

      <Section title="Checks">
        <ul className="wb-checks">
          <li data-tone={health.crash ? "bad" : health.ready ? "good" : undefined}>
            {health.crash ? `Crashed: ${health.crash}` : health.ready ? "Rendered" : "Loading…"}
          </li>
          <li data-tone={health.errors.length > 0 ? "bad" : "good"}>
            {health.errors.length} console errors, {health.warnings.length} warnings
          </li>
          <li data-tone={geometry.scrolls ? "warn" : "good"}>
            {geometry.scrolls ? "Scrolls sideways at this size" : "No sideways scroll"}
          </li>
          <li data-tone={missing.length > 0 ? "warn" : "good"}>
            {health.requests.length} requests, {missing.length} with no mock data
          </li>
        </ul>
        {health.errors.length + health.warnings.length + missing.length > 0 ? (
          <details className="wb-log">
            <summary>Details</summary>
            {health.errors.map((text, index) => (
              <p key={`e${index}`} data-tone="bad">
                {text}
              </p>
            ))}
            {missing.map((request, index) => (
              <p key={`m${index}`} data-tone="warn">
                No mock: {request.method} {request.path}
              </p>
            ))}
            {health.warnings.map((text, index) => (
              <p key={`w${index}`} data-tone="warn">
                {text}
              </p>
            ))}
          </details>
        ) : null}
      </Section>

      <Section title="Review">
        <div className="wb-verdict">
          <button type="button" data-tone="good" aria-pressed={review?.verdict === "ok"} onClick={() => mark("ok")}>
            Looks good
          </button>
          <button
            type="button"
            data-tone="bad"
            aria-pressed={review?.verdict === "issue"}
            onClick={() => mark("issue")}
          >
            Needs work
          </button>
        </div>
        <textarea
          className="wb-note"
          rows={2}
          placeholder="What is wrong, and in which state?"
          aria-label="Review note"
          value={review?.note ?? ""}
          onChange={(event) => mark(review?.verdict ?? "issue", event.target.value)}
        />
        {review ? (
          <button type="button" className="wb-link" onClick={() => setReview(story.id, undefined)}>
            Clear this review
          </button>
        ) : null}
      </Section>

      <Section title="Share">
        <div className="wb-actions">
          <button type="button" onClick={() => void navigator.clipboard.writeText(window.location.href)}>
            Copy link
          </button>
          <a href={url} target="_blank" rel="noreferrer">
            Open alone
          </a>
          <button type="button" onClick={props.onReload}>
            Reload
          </button>
        </div>
        {story.dropped ? <p className="wb-note-text">Not covered: {story.dropped}</p> : null}
      </Section>
    </aside>
  )
}
