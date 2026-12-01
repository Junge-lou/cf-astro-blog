(() => {
	function createCard(item, index) {
		const card = document.createElement("article");
		card.className = `shuoshuo-card glass-panel ${index % 2 === 1 ? "right" : "left"}`;

		const content = document.createElement("p");
		content.className = "shuoshuo-card-content";
		content.textContent = item.content;

		const time = document.createElement("time");
		time.className = "shuoshuo-card-time";
		time.dateTime = item.createdAt;
		time.textContent = item.createdAtLabel;

		card.append(content, time);
		return card;
	}

	function initShuoshuoHistory() {
		const list = document.querySelector("[data-shuoshuo-list]");
		const button = document.querySelector("[data-shuoshuo-load-more]");
		const status = document.querySelector("[data-shuoshuo-status]");
		if (!list || !button || button.dataset.ready === "true") return;

		button.dataset.ready = "true";
		const defaultLabel = button.textContent;

		button.addEventListener("click", async () => {
			const before = button.dataset.before;
			const beforeId = button.dataset.beforeId;
			if (!before || !beforeId) {
				button.remove();
				return;
			}

			button.disabled = true;
			button.textContent = "加载中…";
			if (status) status.textContent = "";

			try {
				const url = new URL(button.dataset.endpoint || "/api/shuoshuo", location.origin);
				url.searchParams.set("before", before);
				url.searchParams.set("beforeId", beforeId);
				url.searchParams.set("limit", "20");
				if (button.dataset.apiVersion) {
					url.searchParams.set("v", button.dataset.apiVersion);
				}

				const response = await fetch(url, {
					headers: { accept: "application/json" },
				});
				const payload = await response.json().catch(() => null);
				if (!response.ok || !payload || !Array.isArray(payload.items)) {
					throw new Error(payload?.error || `HTTP ${response.status}`);
				}

				for (const item of payload.items) {
					list.append(createCard(item, list.childElementCount));
				}

				if (payload.nextCursor) {
					button.dataset.before = payload.nextCursor.createdAt;
					button.dataset.beforeId = String(payload.nextCursor.id);
					button.textContent = defaultLabel;
				} else {
					button.remove();
					if (status) status.textContent = "已经加载全部说说。";
				}
			} catch (error) {
				console.error("[shuoshuo] 加载历史失败", error);
				button.textContent = defaultLabel;
				if (status) status.textContent = "加载失败，请稍后重试。";
			} finally {
				if (button.isConnected) button.disabled = false;
			}
		});
	}

	document.addEventListener("astro:page-load", initShuoshuoHistory);
	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", initShuoshuoHistory, { once: true });
	} else {
		initShuoshuoHistory();
	}
})();
