const $ = id => document.getElementById(id);
let account = null, files = [], registering = false;
const endpoint = action => `/.netlify/functions/api?action=${encodeURIComponent(action)}`;
const MAX_SIZE = 100 * 1024 * 1024;
const PART_SIZE = 4 * 1024 * 1024; // ta sama wartość jest w netlify/functions/api.mjs
const fileUrl = (action, id, part) => `${endpoint(action)}&id=${encodeURIComponent(id)}${part === undefined ? "" : `&part=${part}`}`;
const titleOf = file => file.title || file.name;
async function request(url, options) {
  let response;
  try { response = await fetch(url, options); } catch { throw new Error("Brak połączenia z serwerem. Spróbuj ponownie."); }
  let data;
  try { data = await response.json(); } catch { throw new Error(`Serwer nie odpowiedział poprawnie (kod ${response.status}). Spróbuj ponownie.`); }
  if (!response.ok) throw new Error(data.error || "Wystąpił błąd.");
  return data;
}
const api = (action, body) => request(endpoint(action), body === undefined ? {} : {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
});
const sendBinary = (url, body) => request(url, {
  method: "POST", headers: { "Content-Type": "application/octet-stream" }, body
});
// Zmniejsza zdjęcie w przeglądarce, żeby biblioteka szybko się wczytywała.
async function prepareImage(file) {
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    const scale = Math.min(1, 1000 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fffbed";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) throw new Error();
    return blob;
  } catch { throw new Error("Nie udało się odczytać zdjęcia. Wybierz plik JPG, PNG lub WebP."); }
  finally { URL.revokeObjectURL(source); }
}
async function downloadParts(file, link) {
  if (link.dataset.busy) return;
  link.dataset.busy = "1";
  const label = link.textContent;
  $("status").textContent = "";
  try {
    const chunks = [];
    for (let part = 0; part < file.parts; part++) {
      link.textContent = `Pobieranie ${Math.round(part / file.parts * 100)}%`;
      const response = await fetch(fileUrl("download", file.id, part));
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error);
      chunks.push(await response.blob());
    }
    const blob = new Blob(chunks, { type: "application/octet-stream" });
    if (blob.size !== file.size) throw new Error();
    const save = element("a");
    save.href = URL.createObjectURL(blob);
    save.download = file.name;
    save.click();
    setTimeout(() => URL.revokeObjectURL(save.href), 60000);
  } catch (error) {
    $("status").textContent = `Nie udało się pobrać pliku „${titleOf(file)}”. ${error.message || "Spróbuj ponownie."}`;
  } finally { link.textContent = label; delete link.dataset.busy; }
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function setAccount(name) {
  account = name;
  $("accountLabel").textContent = name || "Gość";
  $("accountButton").hidden = !!name;
  $("logout").hidden = !name;
  $("admin").hidden = name !== "Ziemkot";
}
function authMode(register) {
  registering = register;
  $("authTitle").textContent = register ? "Załóż konto" : "Logowanie";
  $("authIntro").textContent = register ? "Utwórz konto, aby pobierać pliki." : "Zaloguj się, aby pobierać pliki.";
  $("authSubmit").textContent = register ? "Zarejestruj się" : "Zaloguj się";
  $("switchAuth").textContent = register ? "Masz konto? Zaloguj się" : "Nie masz konta? Zarejestruj się";
  $("password").autocomplete = register ? "new-password" : "current-password";
  $("authError").textContent = "";
}
function openAuth() {
  authMode(false);
  $("authDialog").showModal();
  $("username").focus();
}
function empty(title, description, login = false) {
  const card = element("div", "empty-card");
  card.append(element("div", "empty-icon", "▤"));
  const copy = element("div");
  copy.append(element("h3", "", title), element("p", "", description));
  if (login) {
    const button = element("button", "primary", "Zaloguj się / Załóż konto");
    button.onclick = openAuth;
    copy.append(button);
  }
  card.append(copy);
  $("fileList").append(card);
}
function sizeLabel(bytes) {
  return bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}
function render() {
  $("fileList").replaceChildren();
  $("count").textContent = account ? `Pliki: ${files.length}` : "Dla zalogowanych";
  if (!account) {
    empty("Zaloguj się do biblioteki", "Po zalogowaniu zobaczysz pliki udostępnione przez Ziemkota.", true);
    return;
  }
  const query = $("search").value.trim().toLocaleLowerCase("pl");
  const filtered = files.filter(f => `${f.title || ""}\n${f.name}\n${f.description || ""}`.toLocaleLowerCase("pl").includes(query));
  if (!filtered.length) {
    empty(query ? "Brak wyników" : "Biblioteka jest pusta", query ? "Spróbuj innego słowa." : "Pliki pojawią się tutaj po dodaniu ich przez Ziemkota.");
    return;
  }
  for (const file of filtered) {
    const card = element("article", "file-card");
    const info = element("div", "file-info");
    const ext = file.name.includes(".") ? file.name.split(".").pop().slice(0, 5).toUpperCase() : "PLIK";
    const detail = element("div");
    detail.append(element("h3", "", titleOf(file)), element("p", "file-meta", `${file.title && file.title !== file.name ? `${file.name} · ` : ""}${sizeLabel(file.size)} · ${new Date(file.created).toLocaleDateString("pl-PL")}`));
    info.append(element("div", "file-icon", ext), detail);
    const actions = element("div", "actions");
    const download = element("a", "small-action", "↓ Pobierz");
    download.href = fileUrl("download", file.id);
    if (file.parts > 1) download.onclick = event => { event.preventDefault(); downloadParts(file, download); };
    actions.append(download);
    if (account === "Ziemkot") {
      const remove = element("button", "small-action danger", "Usuń");
      remove.onclick = async () => {
        if (!confirm(`Usunąć plik „${titleOf(file)}”?`)) return;
        try { await api("delete", { id: file.id }); await refresh(); }
        catch (error) { $("status").textContent = error.message; }
      };
      actions.append(remove);
    }
    if (file.image) {
      const picture = element("img", "file-image");
      picture.src = fileUrl("image", file.id);
      picture.alt = `Zdjęcie: ${titleOf(file)}`;
      picture.loading = "lazy";
      card.append(picture);
    }
    card.append(info);
    if (file.description) card.append(element("p", "file-description", file.description));
    card.append(actions);
    $("fileList").append(card);
  }
}
async function refresh() {
  $("status").textContent = "";
  if (account) {
    const data = await api("list");
    files = data.files;
  } else files = [];
  render();
}
$("accountButton").onclick = openAuth;
$("closeDialog").onclick = () => $("authDialog").close();
$("switchAuth").onclick = () => authMode(!registering);
$("search").oninput = render;
$("authForm").onsubmit = async event => {
  event.preventDefault();
  $("authSubmit").disabled = true;
  try {
    const data = await api(registering ? "register" : "login", { name: $("username").value, password: $("password").value });
    setAccount(data.name);
    $("authForm").reset();
    $("authDialog").close();
    await refresh();
    $("biblioteka").scrollIntoView();
  } catch (error) { $("authError").textContent = error.message; }
  finally { $("authSubmit").disabled = false; }
};
$("logout").onclick = async () => {
  try { await api("logout", {}); setAccount(null); await refresh(); }
  catch (error) { $("status").textContent = error.message; }
};
let previewUrl = null, suggestedTitle = "";
function showPreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  const image = $("uploadImage").files[0];
  previewUrl = image ? URL.createObjectURL(image) : null;
  $("imagePreview").hidden = !image;
  if (image) $("imagePreview").src = previewUrl; else $("imagePreview").removeAttribute("src");
}
function uploadMessage(text, failed = false) {
  $("uploadStatus").textContent = text;
  $("uploadStatus").classList.toggle("error", failed);
}
$("uploadImage").onchange = showPreview;
$("uploadFile").onchange = () => {
  const file = $("uploadFile").files[0];
  uploadMessage("");
  if (!file) return;
  if (!$("uploadTitle").value.trim() || $("uploadTitle").value === suggestedTitle) {
    suggestedTitle = file.name.replace(/\.[^.]+$/, "").slice(0, 100);
    $("uploadTitle").value = suggestedTitle;
  }
  if (file.size > MAX_SIZE) uploadMessage(`Ten plik ma ${sizeLabel(file.size)}. Limit to 100 MB.`, true);
};
$("uploadForm").onsubmit = async event => {
  event.preventDefault();
  const file = $("uploadFile").files[0], image = $("uploadImage").files[0];
  const title = $("uploadTitle").value.trim(), description = $("uploadDescription").value.trim();
  if (!file) return;
  if (!title) { uploadMessage("Podaj nazwę pliku.", true); return; }
  if (file.size === 0) { uploadMessage("Ten plik jest pusty. Wybierz inny.", true); return; }
  if (file.size > MAX_SIZE) { uploadMessage(`Ten plik ma ${sizeLabel(file.size)}. Limit to 100 MB.`, true); return; }
  const id = crypto.randomUUID();
  let started = false;
  $("uploadSubmit").disabled = true;
  uploadMessage("Przygotowywanie…");
  try {
    const picture = image && await prepareImage(image);
    started = true;
    if (picture) await sendBinary(fileUrl("image", id), picture);
    const parts = Math.ceil(file.size / PART_SIZE);
    for (let part = 0; part < parts; part++) {
      uploadMessage(`Wysyłanie pliku… ${Math.round(part / parts * 100)}%`);
      const chunk = file.slice(part * PART_SIZE, (part + 1) * PART_SIZE);
      try { await sendBinary(fileUrl("part", id, part), chunk); }
      catch { await sendBinary(fileUrl("part", id, part), chunk); }
    }
    await api("upload", { id, name: file.name, title, description, size: file.size });
    started = false;
    $("uploadForm").reset();
    showPreview();
    uploadMessage(`Dodano plik „${title}”.`);
    await refresh();
  } catch (error) {
    if (started) api("delete", { id }).catch(() => {});
    uploadMessage(error.message || "Nie udało się dodać pliku.", true);
  } finally { $("uploadSubmit").disabled = false; }
};
render();
(async () => {
  try {
    const data = await api("session");
    setAccount(data.name);
    await refresh();
  } catch {
    if (location.protocol === "file:") $("status").textContent = "Podgląd HTML. Logowanie działa po uruchomieniu na Netlify.";
  }
})();
