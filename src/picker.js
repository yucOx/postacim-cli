    const list = document.getElementById('list');
    const filter = document.getElementById('filter');
    const share = document.getElementById('share');
    const selection = document.getElementById('selection');
    let all = [];
    let selected = null;
    const render = () => {
      const query = filter.value.trim().toLocaleLowerCase('tr-TR');
      const sources = all.filter(s => (s.name || s.id).toLocaleLowerCase('tr-TR').includes(query));
      selected = null;
      share.disabled = true;
      selection.textContent = 'Kaynak seçilmedi';
      list.innerHTML = '';
      if (!sources.length) {
        list.innerHTML = '<div class="empty">Eşleşen kaynak bulunamadı.</div>';
        return;
      }
      const section = (title, items) => {
        if (!items.length) return;
        const h = document.createElement('h2');
        h.className = 'label';
        h.textContent = title;
        list.appendChild(h);
        const grid = document.createElement('div');
        grid.className = 'grid';
        for (const s of items) {
          const card = document.createElement('button');
          card.className = 'card';
          card.setAttribute('aria-pressed', 'false');
          card.title = s.name || s.id;
          const img = document.createElement('img');
          img.alt = '';
          img.src = s.thumb;
          card.appendChild(img);
          const name = document.createElement('span');
          name.style.display = 'block';
          name.className = 'name';
          name.textContent = s.name || s.id;
          card.appendChild(name);
          card.onclick = () => {
            list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
            card.setAttribute('aria-pressed', 'true');
            selected = s.id;
            selection.textContent = card.title;
            share.disabled = false;
          };
          grid.appendChild(card);
        }
        list.appendChild(grid);
      };
      section('Ekranlar', sources.filter((s) => s.kind === 'screen'));
      section('Pencereler', sources.filter((s) => s.kind === 'window'));
    };
    window.postacim.onSources((sources, audio) => {
      all = sources;
      document.getElementById('audio').textContent = audio ? 'Sistem sesi paylaşımı istendi.' : 'Sistem sesi kapalı.';
      render();
      filter.focus();
    });
    filter.oninput = render;
    share.onclick = () => {
      if (!selected) return;
      share.disabled = true;
      window.postacim.pick(selected);
    };
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        window.postacim.cancelShare();
      }
    });
    document.getElementById('cancel').onclick = () => window.postacim.cancelShare();

