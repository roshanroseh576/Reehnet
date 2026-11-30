// Index.js – Live time display + maintenance interactivity
// Blue-white theme only. No external dependencies.

document.addEventListener('DOMContentLoaded', () => {
  // ---------- Live clock (updates every second) ----------
  const liveClockEl = document.getElementById('liveClock');

  function updateClock() {
    if (!liveClockEl) return;
    const now = new Date();
    let hours = now.getHours();
    const minutes = now.getMinutes().toString().padStart(2, '0');
    const seconds = now.getSeconds().toString().padStart(2, '0');

    // Convert to 12-hour format with Tamil-style AM/PM
    const period = hours >= 12 ? 'மாலை' : 'காலை';
    let displayHours = hours % 12;
    if (displayHours === 0) displayHours = 12;

    const formattedTime = `${displayHours.toString().padStart(2, '0')}:${minutes}:${seconds} ${period}`;
    liveClockEl.textContent = formattedTime;
  }

  // Initialize immediately and update every second
  updateClock();
  setInterval(updateClock, 1000);

  // ---------- Interactive hover effect on the message card ----------
  const messageBox = document.querySelector('.glass-message-box');
  if (messageBox) {
    messageBox.addEventListener('mouseenter', () => {
      messageBox.style.transform = 'scale(1.01)';
      messageBox.style.boxShadow =
        '0 35px 55px -16px rgba(0, 110, 255, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.9) inset';
    });
    messageBox.addEventListener('mouseleave', () => {
      messageBox.style.transform = 'scale(1)';
      messageBox.style.boxShadow =
        '0 30px 45px -18px rgba(0, 80, 200, 0.4), 0 0 0 1px rgba(255, 255, 255, 0.7) inset, 0 0 30px rgba(0, 140, 255, 0.2)';
    });
  }

  // ---------- Status message hover ----------
  const statusMsg = document.querySelector('.status-message');
  if (statusMsg) {
    statusMsg.addEventListener('mouseenter', () => {
      statusMsg.style.transition = 'background 0.2s';
      statusMsg.style.background = 'rgba(255, 255, 255, 0.95)';
    });
    statusMsg.addEventListener('mouseleave', () => {
      statusMsg.style.background = 'white';
    });
  }

  // ---------- Tooltip on icon ----------
  const iconWrapper = document.querySelector('.icon-wrapper');
  if (iconWrapper) {
    iconWrapper.setAttribute('title', 'Reehnet பராமரிப்பு பணிகள் நடைபெறுகின்றன');
  }

  // ---------- Friendly console log ----------
  console.log(
    '%c🔵 Reehnet maintenance active — 12.51 PM to 6 PM. We apologize for the inconvenience. நன்றி!',
    'color: #0a6eff; font-weight: 600; font-size: 13px;'
  );
});