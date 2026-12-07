import { coordinationSteps } from "./coordination-steps";

function mountExample(root: HTMLElement) {
  const find = <T extends HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const [play, previous, next, reset] =
    root.querySelectorAll<HTMLButtonElement>(".coord-transport button");
  const stepButtons = [
    ...root.querySelectorAll<HTMLButtonElement>(".coord-step-list button"),
  ];
  const cards = [...root.querySelectorAll<HTMLElement>(".coord-node")].map(
    (card) => ({
      card,
      badge: card.querySelector<HTMLElement>(".coord-node-top b")!,
      description: card.querySelector("p")!,
      result: card.querySelector("strong")!,
    }),
  );
  let index = 0;
  let timer: number | undefined;
  const last = coordinationSteps.length - 1;

  function show(stepIndex: number, playing = false) {
    window.clearTimeout(timer);
    index = stepIndex;
    const step = coordinationSteps[index];
    const complete = index === last;
    root.dataset.playing = String(playing);
    play.textContent = playing
      ? "Pause"
      : complete
        ? "Play Again"
        : "Play Example";
    previous.disabled = index === 0;
    next.disabled = complete;
    const status = playing ? "Loading" : complete ? "Complete" : "Paused";
    find(".coord-meta span:last-child").textContent =
      `${status} · Step ${index + 1} of ${last + 1}`;
    find(".coord-story > span").textContent = String(index + 1).padStart(
      2,
      "0",
    );
    find(".coord-story h3").textContent = step.title;
    find(".coord-story p").textContent = step.summary;
    find(".coord-branch-arrow span").textContent = step.patch;
    find(".revision-route-line").classList.toggle("active", step.revision);
    cards.forEach(({ card, badge, description, result }, i) => {
      const node = step.nodes[i];
      card.dataset.state = node.state;
      badge.hidden = !node.status;
      badge.textContent = node.status;
      description.textContent = node.description;
      result.textContent = node.result;
    });
    stepButtons.forEach((button, i) => {
      if (index === i) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
      button.dataset.passed = String(i < index);
    });
    if (playing)
      timer = window.setTimeout(() => show(index + 1, index + 1 < last), 2000);
  }

  const controls = new AbortController();
  const options = { signal: controls.signal };
  play.addEventListener(
    "click",
    () => show(index === last ? 0 : index, root.dataset.playing !== "true"),
    options,
  );
  previous.addEventListener("click", () => show(index - 1), options);
  next.addEventListener("click", () => show(index + 1), options);
  reset.addEventListener("click", () => show(0), options);
  stepButtons.forEach((button, i) =>
    button.addEventListener("click", () => show(i), options),
  );
  return () => {
    controls.abort();
    window.clearTimeout(timer);
  };
}

class CoordinationExample extends HTMLElement {
  private cleanup?: () => void;
  connectedCallback() {
    this.cleanup = mountExample(this);
  }
  disconnectedCallback() {
    this.cleanup?.();
  }
}
customElements.define("coordination-example", CoordinationExample);
