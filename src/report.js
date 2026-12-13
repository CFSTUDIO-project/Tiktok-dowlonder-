const $ = (selector) => document.querySelector(selector);

const reportView = $("#reportView");
const reportForm = $("#reportForm");
const openButton = $("#openReport");
const backButton = $("#reportBack");
const imageInput = $("#reportImageInput");
const imagePreview = $("#reportImagePreview");
const filePreview = $("#reportFilePreview");
const fileName = $("#reportFileName");
const statusBox = $("#reportStatus");
const submitButton = $("#submitReport");
const detailsField = $("#reportDetails");
const charCount = $("#reportCharCount");

let selectedImage = null;
let previewUrl = null;
let openedAt = Date.now();

function showReportStatus(message, type = "error") {
  statusBox.hidden = false;
  statusBox.className = "report-status" + (type === "success" ? " success" : "");
  statusBox.textContent = message;
}

function clearSelectedImage() {
  selectedImage = null;
  imageInput.value = "";
  filePreview.hidden = true;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  imagePreview.removeAttribute("src");
  fileName.textContent = "";
}

function setReportView(active) {
  reportView.hidden = !active;
  document.querySelector(".page-shell").classList.toggle("report-mode", active);
  if (active) {
    openedAt = Date.now();
    $("#reportStartedAt").value = String(openedAt);
    window.scrollTo({ top: 0, behavior: "smooth" });
    window.setTimeout(() => $("#reportName").focus({ preventScroll: true }), 180);
  } else {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

openButton?.addEventListener("click", () => setReportView(true));
backButton?.addEventListener("click", () => setReportView(false));

detailsField?.addEventListener("input", () => {
  charCount.textContent = detailsField.value.length.toLocaleString() + " / 1500";
});

imageInput?.addEventListener("change", () => {
  const file = imageInput.files?.[0];
  if (!file) return;
  const allowed = ["image/png", "image/jpeg", "image/webp"];
  if (!allowed.includes(file.type)) {
    clearSelectedImage();
    showReportStatus("Please choose a PNG, JPG, or WebP image.");
    return;
  }
  if (file.size > 1.5 * 1024 * 1024) {
    clearSelectedImage();
    showReportStatus("That image is larger than 1.5 MB. Choose a smaller screenshot.");
    return;
  }
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  selectedImage = file;
  previewUrl = URL.createObjectURL(file);
  imagePreview.src = previewUrl;
  fileName.textContent = file.name;
  filePreview.hidden = false;
  statusBox.hidden = true;
});

$("#removeReportImage")?.addEventListener("click", clearSelectedImage);

function readImageAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("The screenshot could not be read. Choose it again."));
    reader.onload = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      if (comma < 0) return reject(new Error("The screenshot data is invalid."));
      resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

reportForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!reportForm.reportValidity()) return;

  const payload = {
    name: $("#reportName").value.trim(),
    email: $("#reportEmail").value.trim(),
    category: $("#reportCategory").value,
    details: detailsField.value.trim(),
    website: $("#reportWebsite").value,
    startedAt: Number($("#reportStartedAt").value),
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
      showReportStatus(error.message || "Could not read the screenshot.");
      return;
    }
  }

  submitButton.disabled = true;
  submitButton.classList.add("is-loading");
  submitButton.querySelector(".report-submit-copy strong").textContent = "Sending report…";
  submitButton.querySelector(".report-submit-copy small").textContent = "CONNECTING TO SUPPORT";
  statusBox.hidden = true;

  try {
    const response = await fetch("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({}));

    if (!response.ok || result.ok !== true) {
      const message = response.status === 503
        ? "The report service is not configured yet. Please try again later."
        : response.status === 429
          ? "Too many reports were sent from this connection. Please try again in 15 minutes."
          : result.error || "The report could not be sent. Please try again.";
      throw new Error(message);
    }

    reportForm.reset();
    clearSelectedImage();
    charCount.textContent = "0 / 1500";
    showReportStatus("Report sent successfully. Thank you for helping improve TIKDOWN.", "success");
  } catch (error) {
    showReportStatus(error?.message || "Network error. Please check your connection and try again.");
  } finally {
    submitButton.disabled = false;
    submitButton.classList.remove("is-loading");
    submitButton.querySelector(".report-submit-copy strong").textContent = "Send report";
    submitButton.querySelector(".report-submit-copy small").textContent = "DELIVER TO TIKDOWN SUPPORT";
  }
});

window.addEventListener("pagehide", () => {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
});
