export function apiUrl(path) {
  return `/api${path}`;
}

async function sendRequest(path, options = {}, setJsonContentType = true) {
  const headers = { ...(options.headers || {}) };
  if (setJsonContentType && !(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }
  return fetch(apiUrl(path), {
    credentials: "include",
    headers,
    ...options
  });
}

async function sendWithRefresh(path, options = {}, setJsonContentType = true) {
  let response = await sendRequest(path, options, setJsonContentType);
  if (response.status !== 401 || path === "/auth/login" || path === "/auth/refresh") {
    return response;
  }

  const refreshResponse = await fetch(apiUrl("/auth/refresh"), {
    method: "POST",
    credentials: "include"
  });
  if (refreshResponse.status === 401) {
    window.dispatchEvent(new Event("rentify:session-expired"));
    return response;
  }
  const refreshData = await refreshResponse.json().catch(() => ({}));
  if (!refreshResponse.ok) {
    throw new Error(refreshData.error || `Refresh failed (${refreshResponse.status})`);
  }
  if (refreshData.success !== true) {
    window.dispatchEvent(new Event("rentify:session-expired"));
    return response;
  }

  return sendRequest(path, options, setJsonContentType);
}

export async function api(path, options = {}) {
  const response = await sendWithRefresh(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

export async function downloadFile(path, filename) {
  const response = await sendWithRefresh(path, { credentials: "include" }, false);
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "Download failed");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
