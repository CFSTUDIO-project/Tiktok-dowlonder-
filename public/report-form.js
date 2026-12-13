(() => {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const form = byId("reportForm");
  if (!form) return;

  const imageInput = byId("reportImageInput");
  const imagePreview = byId("reportImagePreview");
  const filePreview = byId("reportFilePreview");
  const fileName = byId("reportFileName");
  const statusBox = byId("reportStatus");
  const submitButton = byId("submitReport");
  const detailsField = byId("reportDetails");
  const charCount = byId("reportCharCount");
  const startedAtField = byId("reportStartedAt");
  const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
  let selectedImage = null;
  let previewUrl = null;
  let formOpenedAt = Date.now();

  if (startedAtField) startedAtField.value = String(formOpenedAt);

  function showStatus(message, type = "error") {
    if (!statusBox) return;
    statusBox.hidden = false;
    statusBox.className = "report-status" + (type === "success" ? " success" : "");
    statusBox.textContent = message;
    statusBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function clearSelectedImage() {
    selectedImage = null;
    if (imageInput) imageInput.value = "";
    if (filePreview) filePreview.hidden = true;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    imagePreview?.removeAttribute("src");
    if (fileName) fileName.textContent = "";
  }

  function readImageAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("The screenshot could not be read. Please choose it again."));
      reader.onload = () => {
        const result = String(reader.result || "");
        const comma = result.indexOf(",");
        if (comma < 0) return reject(new Error("The screenshot data is invalid."));
        resolve(result.slice(comma + 1));
      };
      reader.readAsDataURL(file);
    });
  }

  function setBusy(busy) {
    if (!submitButton) return;
    submitButton.disabled = busy;
    submitButton.setAttribute("aria-busy", String(busy));
    submitButton.classList.toggle("is-loading", busy);
    const title = submitButton.querySelector(".report-submit-copy strong");
    const subtitle = submitButton.querySelector(".report-submit-copy small");
    if (title) title.textContent = busy ? "Sending report…" : "Send report";
    if (subtitle) subtitle.textContent = busy ? "CONNECTING TO SUPPORT" : "DELIVER TO TIKDOWN SUPPORT";
  }

  detailsField?.addEventListener("input", () => {
    if (charCount) charCount.textContent = detailsField.value.length.toLocaleString() + " / 1500";
  });

  form.addEventListener("focusin", () => {
    if (Date.now() - formOpenedAt > 12 * 60 * 60 * 1000) {
      formOpenedAt = Date.now();
      if (startedAtField) startedAtField.value = String(formOpenedAt);
    }
  }, { once: true });

  imageInput?.addEventListener("change", () => {
    const file = imageInput.files?.[0];
    if (!file) return;
    const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
    if (!allowedTypes.has(file.type)) {
      clearSelectedImage();
      showStatus("Please choose a PNG, JPG, or WebP image.");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      clearSelectedImage();
      showStatus("This image is larger than 1.5 MB. Choose a smaller screenshot.");
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    selectedImage = file;
    previewUrl = URL.createObjectURL(file);
    if (imagePreview) imagePreview.src = previewUrl;
    if (fileName) fileName.textContent = file.name;
    if (filePreview) filePreview.hidden = false;
    if (statusBox) statusBox.hidden = true;
  });

  byId("removeReportImage")?.addEventListener("click", clearSelectedImage);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    if (!submitButton || submitButton.disabled) return;

    const payload = {
      name: byId("reportName")?.value.trim() || "",
      email: byId("reportEmail")?.value.trim() || "",
      category: byId("reportCategory")?.value || "",
      details: detailsField?.value.trim() || "",
      website: byId("reportWebsite")?.value || "",
      startedAt: Number(startedAtField?.value || formOpenedAt),
      page: window.location.pathname,
      userAgent: navigator.userAgent.slice(0, 240)
    };

    if (selectedImage) {
      try {
        payload.image = {
          filename: selectedImage.name,
          contentType: selectedImage.type,
          base64: await readImageAsBase64(selectedImage)
        };
      } catch (error) {
        showStatus(error?.message || "Could not read the screenshot.");
        return;
      }
    }

    setBusy(true);
    if (statusBox) statusBox.hidden = true;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      const result = await response.json().catch(() => ({}));

      if (!response.ok || result.ok !== true) {
        const message = response.status === 503
          ? "Report email is not configured yet. Please try again later."
          : response.status === 429
            ? "Too many reports from this connection. Please try again in 15 minutes."
            : result.error || "The report could not be sent. Please try again.";
        throw new Error(message);
      }

      form.reset();
      clearSelectedImage();
      if (charCount) charCount.textContent = "0 / 1500";
      showStatus("Report sent successfully. Thank you for helping improve TIKDOWN.", "success");
      formOpenedAt = Date.now();
      if (startedAtField) startedAtField.value = String(formOpenedAt);
    } catch (error) {
      showStatus(error?.name === "AbortError"
        ? "The request timed out. Check your connection and try again."
        : error?.message || "Network error. Please check your connection and try again.");
    } finally {
      window.clearTimeout(timeout);
      setBusy(false);
    }
  });

  window.addEventListener("pagehide", () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  });
})();
