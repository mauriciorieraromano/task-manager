const $ = (selector) => document.querySelector(selector);
let token = sessionStorage.getItem('token');

async function api(path, method = 'GET', body) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body && JSON.stringify(body),
  });
  const data = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    if (response.status === 401 && token) setToken(null);
    throw new Error(data.error);
  }
  return data;
}

function setToken(value) {
  token = value;
  if (value) sessionStorage.setItem('token', value);
  else sessionStorage.removeItem('token');
  $('#auth').hidden = Boolean(value);
  $('#board').hidden = !value;
}

// Runs an action and shows any error to the user.
async function run(action) {
  $('#message').textContent = '';
  try {
    await action();
  } catch (error) {
    $('#message').textContent = error.message;
  }
}

async function loadTasks() {
  const tasks = await api('/tasks');
  $('#tasks').replaceChildren(...tasks.map(renderTask));
}

function renderTask(task) {
  const item = document.createElement('li');
  const title = document.createElement('span');
  title.textContent = task.title;
  title.className = task.status;

  const status = document.createElement('select');
  for (const [value, label] of [['pending', 'Pending'], ['in_progress', 'In progress'], ['done', 'Done']]) {
    status.add(new Option(label, value, false, value === task.status));
  }
  status.onchange = () => run(async () => {
    await api(`/tasks/${task.id}`, 'PUT', { status: status.value });
    await loadTasks();
  });

  const remove = document.createElement('button');
  remove.textContent = 'Delete';
  remove.onclick = () => run(async () => {
    await api(`/tasks/${task.id}`, 'DELETE');
    await loadTasks();
  });

  item.append(title, status, remove);
  return item;
}

$('#auth').onsubmit = (event) => {
  event.preventDefault();
  const form = event.target;
  const action = event.submitter.value;
  run(async () => {
    const { token: newToken } = await api(`/${action}`, 'POST', Object.fromEntries(new FormData(form)));
    setToken(newToken);
    form.reset();
    await loadTasks();
  });
};

$('#new-task').onsubmit = (event) => {
  event.preventDefault();
  const form = event.target;
  run(async () => {
    await api('/tasks', 'POST', Object.fromEntries(new FormData(form)));
    form.reset();
    await loadTasks();
  });
};

$('#logout').onclick = () => setToken(null);

setToken(token);
if (token) run(loadTasks);
