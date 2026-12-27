(() => {
  "use strict";

  const STORAGE_KEY = "clocktower-player-circle-v2";
  const MAX_PLAYERS = 24;
  const MIN_AVATAR_SIZE = 40;
  const MAX_AVATAR_SIZE = 240;
  const DEFAULT_AVATAR_SIZE = 96;
  const AVATAR_REFERENCE_DIAMETER = 820;
  const RING_RADIUS_RATIO = 0.41;
  const RING_EDGE_GAP_RATIO = 0.004;
  const LONG_PRESS_MS = 430;
  const STATUS_OPTIONS = {
    townsfolk: [
      { value: "alive", label: "Жив" },
      { value: "dead_vote", label: "мёртв", ariaLabel: "Мёртв, голос есть", hasVote: true },
      { value: "dead_spent", label: "Мёртв" },
    ],
    traveler: [
      { value: "active", label: "В игре" },
      { value: "exiled", label: "Изгнан" },
    ],
  };

  const state = {
    players: [],
    editingRoster: true,
    layoutMode: "round",
    avatarSize: DEFAULT_AVATAR_SIZE,
  };

  const drag = {
    timer: null,
    pointerId: null,
    playerId: null,
    seat: null,
    token: null,
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0,
    offsetX: 0,
    offsetY: 0,
    targetIndex: null,
    originalPlayers: null,
    originalPosition: null,
    active: false,
    moved: false,
    cancelled: false,
  };

  const centerPress = {
    timer: null,
    startX: 0,
    startY: 0,
    suppressClick: false,
    suppressContextUntil: 0,
  };

  let pendingAddPosition = null;
  let pendingAddIndex = null;
  let suppressedPlayerClick = null;
  let currentRingRadiusRatio = RING_RADIUS_RATIO;

  const elements = {
    table: document.querySelector("#table"),
    ring: document.querySelector("#players-ring"),
    statusDialog: document.querySelector("#status-dialog"),
    statusTitle: document.querySelector("#status-title"),
    statusRoleIcon: document.querySelector("#status-role-icon"),
    statusGrid: document.querySelector("#status-grid"),
    addDialog: document.querySelector("#add-dialog"),
    addForm: document.querySelector("#add-form"),
    cancelAdd: document.querySelector("#cancel-add"),
    newName: document.querySelector("#new-player-name"),
    settingsDialog: document.querySelector("#settings-dialog"),
    roundTableSetting: document.querySelector("#round-table-setting"),
    tableShapeLabel: document.querySelector("#table-shape-label"),
    tableShapeHelp: document.querySelector("#table-shape-help"),
    avatarSizeSetting: document.querySelector("#avatar-size-setting"),
    avatarSizeValue: document.querySelector("#avatar-size-value"),
    reviveAll: document.querySelector("#revive-all"),
    rotateLeft: document.querySelector("#rotate-left"),
    rotateRight: document.querySelector("#rotate-right"),
    toast: document.querySelector("#toast"),
  };

  function uid() {
    return globalThis.crypto?.randomUUID?.() || `player-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function validPlayer(player) {
    const statuses = STATUS_OPTIONS[player?.role];
    return player && typeof player.id === "string" && typeof player.name === "string" &&
      Array.isArray(statuses) && statuses.some((status) => status.value === player.status);
  }

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      state.players = Array.isArray(saved?.players) ? saved.players.filter(validPlayer).slice(0, MAX_PLAYERS) : [];
      state.editingRoster = state.players.length === 0 || saved?.editingRoster !== false;
      state.layoutMode = saved?.layoutMode === "free" || saved?.tableShape === "oval" ? "free" : "round";
      state.avatarSize = Math.max(MIN_AVATAR_SIZE, Math.min(MAX_AVATAR_SIZE, Number(saved?.avatarSize) || DEFAULT_AVATAR_SIZE));
    } catch (_error) {
      state.players = [];
      state.editingRoster = true;
      state.layoutMode = "round";
      state.avatarSize = DEFAULT_AVATAR_SIZE;
    }
  }

  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 6,
      players: state.players,
      editingRoster: state.editingRoster,
      layoutMode: state.layoutMode,
      avatarSize: state.avatarSize,
    }));
  }

  function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => { elements.toast.hidden = true; }, 2100);
  }

  function isMuted(player) {
    return player.status === "dead_vote" || player.status === "dead_spent" || player.status === "exiled";
  }

  function statusLabel(player) {
    const status = STATUS_OPTIONS[player.role].find((option) => option.value === player.status);
    return status?.ariaLabel || status?.label || "";
  }

  let roleIconInstance = 0;

  function createRoleIcon(role, muted = false) {
    const templateId = `role-icon-${role === "traveler" ? "traveler" : "townsfolk"}-${muted ? "muted" : "active"}`;
    const icon = document.querySelector(`#${templateId}`).content.firstElementChild.cloneNode(true);
    const idSuffix = `-${roleIconInstance += 1}`;

    icon.querySelectorAll("[id]").forEach((element) => {
      const oldId = element.id;
      const newId = `${oldId}${idSuffix}`;
      icon.querySelectorAll(`[clip-path="url(#${oldId})"]`).forEach((reference) => {
        reference.setAttribute("clip-path", `url(#${newId})`);
      });
      element.id = newId;
    });

    icon.classList.add("role-icon", role === "traveler" ? "traveler-icon" : "house");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    return icon;
  }

  function createStatusRoleIcon(role) {
    const templateId = role === "traveler" ? "status-icon-traveler" : "status-icon-townsfolk";
    const icon = document.querySelector(`#${templateId}`).content.firstElementChild.cloneNode(true);
    icon.classList.add("status-role-art");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    return icon;
  }

  function beginNameEdit(player, container) {
    if (container.querySelector("input")) return;
    const input = document.createElement("input");
    input.className = "name-input";
    input.value = player.name;
    input.maxLength = 40;
    input.setAttribute("aria-label", `Имя игрока ${player.name}`);
    container.replaceChildren(input);
    input.focus();
    input.select();

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      player.name = input.value.trim() || "Игрок";
      save();
      render();
    };
    input.addEventListener("blur", finish);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") input.blur();
      if (event.key === "Escape") {
        input.value = player.name;
        input.blur();
      }
    });
  }

  function removePlayer(id) {
    if (!state.players.some((player) => player.id === id)) return;
    state.players = state.players.filter((player) => player.id !== id);
    if (state.players.length === 0) state.editingRoster = true;
    save();
    render();
  }

  function ringPosition(index, count) {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / count;
    const radius = currentRingRadiusRatio * 100;
    return { left: 50 + Math.cos(angle) * radius, top: 50 + Math.sin(angle) * radius };
  }

  function validFreePosition(position) {
    return position && Number.isFinite(position.left) && Number.isFinite(position.top);
  }

  function ensureFreePositions() {
    const count = Math.max(1, state.players.length);
    state.players.forEach((player, index) => {
      if (!validFreePosition(player.freePosition)) player.freePosition = ringPosition(index, count);
      player.freePosition.left = Math.max(0, Math.min(100, player.freePosition.left));
      player.freePosition.top = Math.max(0, Math.min(100, player.freePosition.top));
    });
  }

  function resetFreePositionsFromRing() {
    const count = Math.max(1, state.players.length);
    state.players.forEach((player, index) => {
      player.freePosition = ringPosition(index, count);
    });
  }

  function playerPosition(player, index, count) {
    if (state.layoutMode === "free") {
      if (!validFreePosition(player.freePosition)) player.freePosition = ringPosition(index, count);
      return player.freePosition;
    }
    return ringPosition(index, count);
  }

  function resizeTableToViewport() {
    const viewportWidth = window.visualViewport?.width || window.innerWidth;
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    const gap = state.layoutMode === "free" ? 0 : viewportWidth <= 820 ? 4 : 12;
    const availableWidth = Math.max(308, viewportWidth - gap);
    const availableHeight = Math.max(308, viewportHeight - gap);
    if (state.layoutMode === "free") {
      elements.table.style.width = `${availableWidth}px`;
      elements.table.style.height = `${availableHeight}px`;
    } else {
      const size = Math.min(availableWidth, availableHeight);
      elements.table.style.width = `${size}px`;
      elements.table.style.height = `${size}px`;
    }
    updateAvatarScale();
  }

  function updateAvatarScale() {
    const count = Math.max(1, state.players.length);
    const tableDiameter = Math.min(elements.table.clientWidth, elements.table.clientHeight);
    const viewportScale = tableDiameter / AVATAR_REFERENCE_DIAMETER;
    const preferredSize = state.avatarSize * viewportScale;
    const ringRadius = tableDiameter * RING_RADIUS_RATIO;
    const availableArc = (Math.PI * 2 * ringRadius) / count;
    const automaticLimit = count <= 2 ? preferredSize : availableArc * 0.68;
    const minimum = MIN_AVATAR_SIZE * viewportScale;
    const avatarSize = state.layoutMode === "free"
      ? preferredSize
      : Math.max(minimum, Math.min(preferredSize, automaticLimit));
    const seatWidth = avatarSize * 1.4;
    const nameSize = avatarSize * 0.156;
    elements.table.style.setProperty("--avatar-size", `${avatarSize.toFixed(1)}px`);
    elements.table.style.setProperty("--seat-width", `${seatWidth.toFixed(1)}px`);
    elements.table.style.setProperty("--name-size", `${nameSize.toFixed(1)}px`);
    elements.table.style.setProperty("--seat-gap", `${(avatarSize * 0.094).toFixed(1)}px`);
    elements.table.style.setProperty("--remove-size", `${(avatarSize * 0.26).toFixed(1)}px`);
    elements.table.style.setProperty("--remove-offset", `${(avatarSize * -0.135).toFixed(1)}px`);
    elements.table.style.setProperty("--remove-font-size", `${(avatarSize * 0.177).toFixed(1)}px`);
    elements.table.style.setProperty("--vote-size", `${(avatarSize * 0.3125).toFixed(1)}px`);
    elements.table.style.setProperty("--vote-offset", `${(avatarSize * -0.0625).toFixed(1)}px`);
    elements.table.style.setProperty("--vote-border", `${(avatarSize * 0.03125).toFixed(1)}px`);
    elements.table.style.setProperty("--vote-font-size", `${(avatarSize * 0.156).toFixed(1)}px`);
    updateRingRadius();
    updateSeatPositions();
  }

  function updateRingRadius() {
    currentRingRadiusRatio = RING_RADIUS_RATIO;
    if (state.layoutMode !== "round") return;

    const tableDiameter = Math.min(elements.table.clientWidth, elements.table.clientHeight);
    const seats = Array.from(elements.ring.children);
    if (!tableDiameter || seats.length === 0) return;

    const edgeGap = tableDiameter * RING_EDGE_GAP_RATIO;
    const seatHeight = Math.max(...seats.map((seat) => seat.offsetHeight));
    const topOverflow = seats.reduce((largestOverflow, seat) => {
      const seatRect = seat.getBoundingClientRect();
      return Array.from(seat.querySelectorAll(".remove-player, .vote-token"))
        .reduce((largest, element) => Math.max(largest, seatRect.top - element.getBoundingClientRect().top), largestOverflow);
    }, 0);
    const radiusThatKeepsTopSeatInside = 0.5 - ((seatHeight / 2 + topOverflow + edgeGap) / tableDiameter);
    currentRingRadiusRatio = Math.max(0, Math.min(RING_RADIUS_RATIO, radiusThatKeepsTopSeatInside));
  }

  function avatarScaleLabel() {
    return `${Math.round((state.avatarSize / DEFAULT_AVATAR_SIZE) * 100)} %`;
  }

  function render() {
    elements.table.classList.toggle("is-editing", state.editingRoster);
    elements.table.classList.toggle("is-free", state.layoutMode === "free");
    document.body.classList.toggle("is-free-layout", state.layoutMode === "free");
    if (state.layoutMode === "free") ensureFreePositions();
    resizeTableToViewport();
    elements.ring.replaceChildren();
    const count = state.players.length;
    state.players.forEach((player, index) => {
      const position = playerPosition(player, index, count);
      const seat = document.createElement("article");
      seat.className = `player-seat role-${player.role}`;
      seat.dataset.playerId = player.id;
      seat.classList.toggle("is-muted", isMuted(player));
      seat.classList.toggle("has-vote", player.role === "townsfolk" && player.status === "dead_vote");
      seat.style.setProperty("--left", `${position.left}%`);
      seat.style.setProperty("--top", `${position.top}%`);

      const token = document.createElement("button");
      token.type = "button";
      token.className = "player-token";
      token.setAttribute("aria-label", `${player.name}, ${player.role === "traveler" ? "странник" : "горожанин"}, ${statusLabel(player)}`);
      token.append(createRoleIcon(player.role, isMuted(player)));

      if (player.status === "dead_vote") {
        const vote = document.createElement("span");
        vote.className = "vote-token";
        vote.textContent = "1";
        vote.setAttribute("aria-label", "Голос не использован");
        token.append(vote);
      }

      token.addEventListener("click", () => {
        if (suppressedPlayerClick === player.id) {
          suppressedPlayerClick = null;
          return;
        }
        if (!state.editingRoster) openStatusDialog(player);
      });
      seat.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        toggleRosterMode();
      });
      attachDragHandlers(token, seat, player);

      const nameWrap = document.createElement("span");
      nameWrap.className = "player-name-wrap";
      const name = document.createElement("button");
      name.type = "button";
      name.className = "player-name";
      name.textContent = player.name;
      name.title = "Изменить имя";
      name.addEventListener("click", () => beginNameEdit(player, nameWrap));
      nameWrap.append(name);

      if (state.editingRoster) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "remove-player";
        remove.textContent = "−";
        remove.setAttribute("aria-label", `Удалить игрока ${player.name}`);
        remove.addEventListener("click", () => removePlayer(player.id));
        seat.append(remove);
      }

      seat.append(token, nameWrap);
      elements.ring.append(seat);
    });
    updateRingRadius();
    updateSeatPositions();
  }

  function targetIndexAt(clientX, clientY) {
    return ringIndexAt(clientX, clientY, state.players.length, true);
  }

  function ringIndexAt(clientX, clientY, count, ignoreCenter = false) {
    if (count < 1) return 0;
    const rect = elements.table.getBoundingClientRect();
    const normalizedX = (clientX - rect.left - rect.width / 2) / (rect.width / 2);
    const normalizedY = (clientY - rect.top - rect.height / 2) / (rect.height / 2);
    if (ignoreCenter && Math.hypot(normalizedX, normalizedY) < 0.28) return null;
    const angle = Math.atan2(normalizedY, normalizedX);
    const fromTop = (angle + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
    return Math.round((fromTop / (Math.PI * 2)) * count) % count;
  }

  function clearDropTarget() {
    elements.ring.querySelectorAll(".is-drop-target").forEach((seat) => seat.classList.remove("is-drop-target"));
  }

  function positionSeatAtIndex(seat, index, count) {
    const position = playerPosition(state.players[index], index, count);
    seat.style.left = `${position.left}%`;
    seat.style.top = `${position.top}%`;
  }

  function updateSeatPositions() {
    const seats = Array.from(elements.ring.children);
    state.players.forEach((player, index) => {
      const seat = seats.find((candidate) => candidate.dataset.playerId === player.id);
      if (seat && seat !== drag.seat) positionSeatAtIndex(seat, index, state.players.length);
    });
  }

  function moveDraggedPlayerTo(targetIndex) {
    const sourceIndex = state.players.findIndex((player) => player.id === drag.playerId);
    if (sourceIndex < 0 || targetIndex === sourceIndex) return;
    const lastIndex = state.players.length - 1;
    const crossesCircleSeam =
      (sourceIndex === 0 && targetIndex === lastIndex) ||
      (sourceIndex === lastIndex && targetIndex === 0);

    if (crossesCircleSeam) {
      [state.players[sourceIndex], state.players[targetIndex]] =
        [state.players[targetIndex], state.players[sourceIndex]];
    } else {
      const [player] = state.players.splice(sourceIndex, 1);
      state.players.splice(Math.min(targetIndex, state.players.length), 0, player);
    }
    drag.targetIndex = targetIndex;
    updateSeatPositions();
  }

  function positionDraggedSeat(clientX, clientY) {
    if (!drag.seat) return;
    const rect = elements.table.getBoundingClientRect();
    const seatRect = drag.seat.getBoundingClientRect();
    const halfWidth = seatRect.width / 2;
    const halfHeight = seatRect.height / 2;
    const x = Math.max(halfWidth, Math.min(rect.width - halfWidth, clientX - rect.left - drag.offsetX));
    const y = Math.max(halfHeight, Math.min(rect.height - halfHeight, clientY - rect.top - drag.offsetY));
    drag.seat.style.left = `${x}px`;
    drag.seat.style.top = `${y}px`;
    if (state.layoutMode === "free") {
      const player = state.players.find((candidate) => candidate.id === drag.playerId);
      if (player) player.freePosition = { left: (x / rect.width) * 100, top: (y / rect.height) * 100 };
      return;
    }
    const targetIndex = targetIndexAt(rect.left + x, rect.top + y);
    if (targetIndex !== null) moveDraggedPlayerTo(targetIndex);
  }

  function activateDrag() {
    clearTimeout(drag.timer);
    drag.timer = null;
    if (drag.cancelled || !drag.seat) return;
    drag.active = true;
    drag.seat.classList.add("is-dragging");
    elements.table.classList.add("is-dragging");
    positionDraggedSeat(drag.currentX, drag.currentY);
    globalThis.navigator?.vibrate?.(18);
  }

  function resetDrag() {
    clearTimeout(drag.timer);
    clearDropTarget();
    drag.seat?.classList.remove("is-dragging");
    elements.table.classList.remove("is-dragging");
    if (drag.token?.hasPointerCapture?.(drag.pointerId)) {
      try { drag.token.releasePointerCapture(drag.pointerId); } catch (_error) { /* Already released. */ }
    }
    drag.timer = null;
    drag.pointerId = null;
    drag.playerId = null;
    drag.seat = null;
    drag.token = null;
    drag.targetIndex = null;
    drag.originalPlayers = null;
    drag.originalPosition = null;
    drag.offsetX = 0;
    drag.offsetY = 0;
    drag.active = false;
    drag.moved = false;
    drag.cancelled = false;
  }

  function finishDrag(cancelled = false) {
    const wasActive = drag.active;
    const seat = drag.seat;
    const playerId = drag.playerId;
    const originalPlayers = drag.originalPlayers;
    const originalPosition = drag.originalPosition;
    const wasMoved = drag.moved;
    if (wasActive && cancelled) {
      if (state.layoutMode === "free") {
        const player = state.players.find((candidate) => candidate.id === playerId);
        if (player && originalPosition) player.freePosition = originalPosition;
      } else if (originalPlayers) {
        state.players = originalPlayers;
      }
    }
    resetDrag();
    if (!wasActive) return;

    seat?.getBoundingClientRect();
    const finalIndex = state.players.findIndex((player) => player.id === playerId);
    if (seat && finalIndex >= 0) positionSeatAtIndex(seat, finalIndex, state.players.length);
    updateSeatPositions();
    if (!cancelled && wasMoved) {
      suppressedPlayerClick = playerId;
      setTimeout(() => {
        if (suppressedPlayerClick === playerId) suppressedPlayerClick = null;
      }, 300);
      save();
    }
  }

  function attachDragHandlers(token, seat, player) {
    token.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || drag.pointerId !== null) return;
      drag.pointerId = event.pointerId;
      drag.playerId = player.id;
      drag.seat = seat;
      drag.token = token;
      drag.startX = event.clientX;
      drag.startY = event.clientY;
      drag.currentX = event.clientX;
      drag.currentY = event.clientY;
      const seatRect = seat.getBoundingClientRect();
      drag.offsetX = event.clientX - (seatRect.left + seatRect.width / 2);
      drag.offsetY = event.clientY - (seatRect.top + seatRect.height / 2);
      drag.targetIndex = state.players.findIndex((candidate) => candidate.id === player.id);
      drag.originalPlayers = state.players.slice();
      drag.originalPosition = validFreePosition(player.freePosition) ? { ...player.freePosition } : null;
      drag.moved = false;
      drag.cancelled = false;
      token.setPointerCapture(event.pointerId);
      if (event.pointerType === "mouse") activateDrag();
      else drag.timer = setTimeout(activateDrag, LONG_PRESS_MS);
    });

    token.addEventListener("pointermove", (event) => {
      if (event.pointerId !== drag.pointerId) return;
      drag.currentX = event.clientX;
      drag.currentY = event.clientY;
      if (!drag.active) {
        const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
        if (distance > 10) {
          drag.cancelled = true;
          clearTimeout(drag.timer);
        }
        return;
      }
      const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
      if (!drag.moved && distance <= 3) return;
      drag.moved = true;
      event.preventDefault();
      positionDraggedSeat(event.clientX, event.clientY);
    });

    token.addEventListener("pointerup", (event) => {
      if (event.pointerId === drag.pointerId) finishDrag(false);
    });
    token.addEventListener("pointercancel", (event) => {
      if (event.pointerId === drag.pointerId) finishDrag(true);
    });
  }

  function toggleRosterMode() {
    if (drag.pointerId !== null) finishDrag(true);
    if (state.players.length === 0) {
      state.editingRoster = true;
      save();
      render();
      showToast("Сначала добавьте игрока");
      return;
    }
    state.editingRoster = !state.editingRoster;
    save();
    render();
    showToast(state.editingRoster ? "Режим состава" : "Режим игры");
  }

  function openStatusDialog(player) {
    elements.statusTitle.textContent = player.name;
    elements.statusRoleIcon.replaceChildren(createStatusRoleIcon(player.role));
    elements.statusRoleIcon.classList.toggle("is-traveler", player.role === "traveler");
    elements.statusRoleIcon.setAttribute("aria-label", player.role === "traveler" ? "Странник" : "Горожанин");
    elements.statusGrid.replaceChildren();
    elements.statusGrid.style.setProperty("--status-columns", STATUS_OPTIONS[player.role].length);

    STATUS_OPTIONS[player.role].forEach((option) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "status-option";
      button.classList.toggle("is-current", player.status === option.value);
      const label = document.createElement("strong");
      label.textContent = option.label;
      if (option.hasVote) {
        const vote = document.createElement("span");
        vote.className = "status-vote-token";
        vote.textContent = "1";
        vote.setAttribute("aria-hidden", "true");
        label.append(vote);
        button.setAttribute("aria-label", option.ariaLabel);
      }
      button.append(label);
      button.addEventListener("click", () => {
        player.status = option.value;
        save();
        elements.statusDialog.close();
        render();
      });
      elements.statusGrid.append(button);
    });
    elements.statusDialog.showModal();
  }

  function freePositionFromPoint(clientX, clientY) {
    const rect = elements.table.getBoundingClientRect();
    return {
      left: Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)),
      top: Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)),
    };
  }

  function openAddDialog(position = null, index = null) {
    if (state.players.length >= MAX_PLAYERS) {
      showToast(`Максимум игроков: ${MAX_PLAYERS}`);
      return;
    }
    pendingAddPosition = validFreePosition(position) ? { ...position } : null;
    pendingAddIndex = Number.isInteger(index) ? index : null;
    elements.addForm.reset();
    elements.addDialog.showModal();
    requestAnimationFrame(() => elements.newName.focus());
  }

  function openSettingsDialog() {
    elements.roundTableSetting.checked = state.layoutMode === "round";
    updateLayoutSettingText();
    elements.avatarSizeSetting.value = String(state.avatarSize);
    elements.avatarSizeValue.value = avatarScaleLabel();
    elements.reviveAll.disabled = state.players.length === 0;
    elements.rotateLeft.disabled = state.players.length < 2;
    elements.rotateRight.disabled = state.players.length < 2;
    elements.settingsDialog.showModal();
  }

  function updateLayoutSettingText() {
    const isRound = state.layoutMode === "round";
    elements.tableShapeLabel.textContent = isRound ? "Равномерно по кругу" : "Как угодно";
    elements.tableShapeHelp.textContent = isRound
      ? "Выключите для свободного размещения"
      : "Игроков можно перемещать по всему экрану";
  }

  function reviveAllPlayers() {
    state.players.forEach((player) => {
      player.status = player.role === "traveler" ? "active" : "alive";
    });
    save();
    render();
    showToast("Все игроки живы");
  }

  function rotatePlayers(direction) {
    if (state.players.length < 2) return;
    if (state.layoutMode === "round") {
      if (direction === "left") state.players.push(state.players.shift());
      else state.players.unshift(state.players.pop());
    } else {
      ensureFreePositions();
      const clockwisePlayers = [...state.players].sort((first, second) => {
        const firstAngle = (Math.atan2(first.freePosition.top - 50, first.freePosition.left - 50) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
        const secondAngle = (Math.atan2(second.freePosition.top - 50, second.freePosition.left - 50) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
        return firstAngle - secondAngle;
      });
      const positions = clockwisePlayers.map((player) => ({ ...player.freePosition }));
      const offset = direction === "left" ? -1 : 1;
      clockwisePlayers.forEach((player, index) => {
        player.freePosition = positions[(index + offset + positions.length) % positions.length];
      });
    }
    save();
    render();
    showToast(direction === "left" ? "Игроки повёрнуты влево" : "Игроки повёрнуты вправо");
  }

  function closeOnBackdrop(event) {
    if (event.target === event.currentTarget) event.currentTarget.close();
  }

  elements.table.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" || event.target.closest(".player-seat")) return;
    centerPress.startX = event.clientX;
    centerPress.startY = event.clientY;
    clearTimeout(centerPress.timer);
    centerPress.timer = setTimeout(() => {
      centerPress.suppressClick = true;
      centerPress.suppressContextUntil = Date.now() + 1200;
      if (state.editingRoster) {
        if (state.layoutMode === "free") openAddDialog(freePositionFromPoint(centerPress.startX, centerPress.startY));
        else openAddDialog(null, ringIndexAt(centerPress.startX, centerPress.startY, state.players.length + 1));
      } else {
        toggleRosterMode();
      }
      globalThis.navigator?.vibrate?.(18);
    }, 520);
  });
  elements.table.addEventListener("pointermove", (event) => {
    if (Math.hypot(event.clientX - centerPress.startX, event.clientY - centerPress.startY) > 10) {
      clearTimeout(centerPress.timer);
    }
  });
  elements.table.addEventListener("pointerup", () => clearTimeout(centerPress.timer));
  elements.table.addEventListener("pointercancel", () => clearTimeout(centerPress.timer));
  elements.table.addEventListener("click", (event) => {
    if (centerPress.suppressClick) {
      event.preventDefault();
      centerPress.suppressClick = false;
    }
  });
  elements.table.addEventListener("contextmenu", (event) => {
    if (event.target.closest(".player-seat")) return;
    event.preventDefault();
    if (Date.now() < centerPress.suppressContextUntil) return;
    if (!state.editingRoster) {
      toggleRosterMode();
      return;
    }
    if (state.layoutMode === "free") openAddDialog(freePositionFromPoint(event.clientX, event.clientY));
    else openAddDialog(null, ringIndexAt(event.clientX, event.clientY, state.players.length + 1));
  });
  elements.addForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = elements.newName.value.trim();
    if (!name) return;
    const role = new FormData(elements.addForm).get("new-role") === "traveler" ? "traveler" : "townsfolk";
    const player = { id: uid(), name: name.slice(0, 40), role, status: role === "traveler" ? "active" : "alive" };
    if (state.layoutMode === "free") {
      player.freePosition = pendingAddPosition || ringPosition(state.players.length, state.players.length + 1);
      state.players.push(player);
    } else {
      state.players.splice(pendingAddIndex ?? state.players.length, 0, player);
    }
    pendingAddPosition = null;
    pendingAddIndex = null;
    save();
    elements.addDialog.close();
    render();
  });
  elements.cancelAdd.addEventListener("click", () => elements.addDialog.close());
  elements.statusDialog.addEventListener("click", closeOnBackdrop);
  elements.addDialog.addEventListener("click", closeOnBackdrop);
  elements.settingsDialog.addEventListener("click", closeOnBackdrop);
  elements.roundTableSetting.addEventListener("change", () => {
    const nextLayoutMode = elements.roundTableSetting.checked ? "round" : "free";
    if (nextLayoutMode === "free" && state.layoutMode !== "free") resetFreePositionsFromRing();
    state.layoutMode = nextLayoutMode;
    updateLayoutSettingText();
    elements.rotateLeft.disabled = state.players.length < 2;
    elements.rotateRight.disabled = state.players.length < 2;
    save();
    render();
  });
  elements.avatarSizeSetting.addEventListener("input", () => {
    state.avatarSize = Number(elements.avatarSizeSetting.value);
    elements.avatarSizeValue.value = avatarScaleLabel();
    save();
    updateAvatarScale();
  });
  elements.reviveAll.addEventListener("click", reviveAllPlayers);
  elements.rotateLeft.addEventListener("click", () => rotatePlayers("left"));
  elements.rotateRight.addEventListener("click", () => rotatePlayers("right"));
  document.addEventListener("keydown", (event) => {
    const target = event.target;
    const isTyping = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
    if (event.key === "Escape") {
      if (state.editingRoster) {
        event.preventDefault();
        [elements.addDialog, elements.statusDialog, elements.settingsDialog].forEach((dialog) => {
          if (dialog.open) dialog.close();
        });
        toggleRosterMode();
      }
      return;
    }
    if (event.code !== "KeyS" || event.ctrlKey || event.metaKey || event.altKey || isTyping || elements.addDialog.open || elements.statusDialog.open) return;
    event.preventDefault();
    if (elements.settingsDialog.open) elements.settingsDialog.close();
    else openSettingsDialog();
  });
  window.addEventListener("resize", resizeTableToViewport, { passive: true });
  window.visualViewport?.addEventListener("resize", resizeTableToViewport, { passive: true });

  load();
  render();
})();
