import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "../src/style.css";
import "../src/design.css";
import { Select } from "../src/Select";
import { Dialog } from "../src/ui";

function Fixture() {
  const [dialog, toggle] = useState(false);
  const [value, change] = useState("a");
  const [extra, add] = useState(false);
  return (
    <>
      <form onSubmit={(event) => event.preventDefault()}>
        <label htmlFor="choice">انتخاب</label>
        <Select name="choice" id="choice" required placeholder="انتخاب کنید">
          <option value="1">تهران</option>
          <option value="2" disabled>
            یزد
          </option>
          <option value="3">شیراز</option>
        </Select>
        <Select
          name="controlled"
          aria-label="English"
          dir="ltr"
          value={value}
          onChange={(event) => change(event.target.value)}
        >
          <option value="a">Apple</option>
          <option value="b">Berry</option>
          {extra && <option value="c">Cherry</option>}
        </Select>
        <Select name="disabled" disabled aria-label="Disabled">
          <option>Unavailable</option>
        </Select>
        <button type="button" onClick={() => add(true)}>
          Add
        </button>
        <button type="reset">Reset</button>
        <button type="submit">Submit</button>
      </form>
      <button onClick={() => toggle(true)}>Dialog</button>
      {dialog && (
        <Dialog title="گزینه‌ها" onClose={() => toggle(false)}>
          <aside style={{ height: "48vh", overflow: "auto" }}>
            <div style={{ height: "40vh" }} />
            <table>
              <tbody>
                <tr>
                  <td style={{ maxWidth: "70vw", overflow: "hidden" }}>
                    <label>
                      مدل
                      <Select defaultValue={35}>
                        {Array.from({ length: 40 }, (_, i) => (
                          <option key={i} value={i}>
                            {i === 35
                              ? "مدل فارسی " + "Long ".repeat(35)
                              : "Model " + i}
                          </option>
                        ))}
                      </Select>
                    </label>
                  </td>
                </tr>
              </tbody>
            </table>
            <div style={{ height: "42vh" }} />
          </aside>
        </Dialog>
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Fixture />
  </StrictMode>,
);
