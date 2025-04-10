import { AuthClient } from "@dfinity/auth-client";
import { Actor, HttpAgent, Identity } from "@dfinity/agent";
import { IDL } from "@dfinity/candid";
// Import backend canister definition only AFTER it's generated
import {
  _SERVICE as BackendService,
  idlFactory as backendIdlFactory,
  init as backendInit,
} from "../../declarations/budget_tracker_backend"; // Adjust path if needed
import Chart from "chart.js/auto"; // Import Chart.js

// --- Global Variables ---
let authClient: AuthClient | null = null;
let identity: Identity | null = null;
let backendActor: BackendService | null = null; // Actor for backend canister

// --- DOM Elements ---
// Buttons
const loginBtn = document.getElementById("loginBtn") as HTMLButtonElement;
const logoutBtn = document.getElementById("logoutBtn") as HTMLButtonElement;
const themeToggleBtn = document.getElementById(
  "themeToggleBtn"
) as HTMLButtonElement;
const addTransactionBtn = document.getElementById(
  "addTransactionBtn"
) as HTMLButtonElement;
const closeTransactionModalBtn = document.getElementById(
  "closeTransactionModalBtn"
) as HTMLButtonElement;
const inviteUserBtn = document.getElementById(
  "inviteUserBtn"
) as HTMLButtonElement;
const applyFiltersBtn = document.getElementById(
  "applyFiltersBtn"
) as HTMLButtonElement;
const clearFiltersBtn = document.getElementById(
  "clearFiltersBtn"
) as HTMLButtonElement;

// Forms & Modals
const transactionModal = document.getElementById(
  "transactionModal"
) as HTMLDivElement;
const transactionForm = document.getElementById(
  "transactionForm"
) as HTMLFormElement;
const budgetForm = document.getElementById("budgetForm") as HTMLFormElement;
const acceptInviteModal = document.getElementById(
  "acceptInviteModal"
) as HTMLDivElement;
const acceptInviteForm = document.getElementById(
  "acceptInviteForm"
) as HTMLFormElement;

// Display Areas
const userInfo = document.getElementById("userInfo") as HTMLSpanElement;
const usernameSpan = document.getElementById("username") as HTMLSpanElement;
const userRoleSpan = document.getElementById("userRole") as HTMLSpanElement;
const userPrincipalSpan = document.getElementById(
  "userPrincipal"
) as HTMLSpanElement;
const appSection = document.getElementById("app") as HTMLElement;
const adminPanel = document.getElementById("adminPanel") as HTMLElement;
const transactionListDiv = document.getElementById(
  "transactionList"
) as HTMLDivElement;
const budgetListDiv = document.getElementById("budgetList") as HTMLDivElement;
const budgetSummaryDiv = document.getElementById(
  "budgetSummary"
) as HTMLDivElement;
const userListUl = document.getElementById("userList") as HTMLUListElement;
const inviteLinkDisplay = document.getElementById(
  "inviteLinkDisplay"
) as HTMLDivElement;
const inviteLinkCode = document.getElementById("inviteLink") as HTMLElement;
const loader = document.getElementById("loader") as HTMLDivElement;
const errorMessageDiv = document.getElementById(
  "errorMessage"
) as HTMLDivElement;
const inviteErrorP = document.getElementById(
  "inviteError"
) as HTMLParagraphElement;

// Form Fields (Transaction Modal)
const transactionIdInput = document.getElementById(
  "transactionId"
) as HTMLInputElement;
const transactionDateInput = document.getElementById(
  "transactionDate"
) as HTMLInputElement;
const transactionAmountInput = document.getElementById(
  "transactionAmount"
) as HTMLInputElement;
const transactionCategoryInput = document.getElementById(
  "transactionCategory"
) as HTMLInputElement;
const transactionPaymentMethodInput = document.getElementById(
  "transactionPaymentMethod"
) as HTMLInputElement;
const transactionNotesInput = document.getElementById(
  "transactionNotes"
) as HTMLTextAreaElement;

// Form Fields (Budget)
const budgetCategoryInput = document.getElementById(
  "budgetCategory"
) as HTMLInputElement;
const budgetAmountInput = document.getElementById(
  "budgetAmount"
) as HTMLInputElement;

// Form Fields (Accept Invite)
const inviteTokenInput = document.getElementById(
  "inviteToken"
) as HTMLInputElement;
const inviteUsernameInput = document.getElementById(
  "inviteUsername"
) as HTMLInputElement;

// Filter Inputs
const filterStartDate = document.getElementById(
  "filterStartDate"
) as HTMLInputElement;
const filterEndDate = document.getElementById(
  "filterEndDate"
) as HTMLInputElement;
const filterMinAmount = document.getElementById(
  "filterMinAmount"
) as HTMLInputElement;
const filterMaxAmount = document.getElementById(
  "filterMaxAmount"
) as HTMLInputElement;
const filterCategory = document.getElementById(
  "filterCategory"
) as HTMLInputElement;
const filterPaymentMethod = document.getElementById(
  "filterPaymentMethod"
) as HTMLInputElement;

// Chart Instance
let categoryChart: Chart | null = null;

// State
let currentUserRole: "Admin" | "Editor" | null = null;

// --- Utility Functions ---

function showLoader(show: boolean) {
  loader.style.display = show ? "block" : "none";
}

function showError(message: string | null) {
  errorMessageDiv.textContent = message ?? "";
  errorMessageDiv.style.display = message ? "block" : "none";
  if (message) {
    console.error("Error:", message);
    setTimeout(() => showError(null), 5000); // Auto-hide after 5 seconds
  }
}

// Format date from nanoseconds BigInt to YYYY-MM-DD string
function formatDate(nanoSecondsBigInt: bigint): string {
  if (!nanoSecondsBigInt || nanoSecondsBigInt <= 0) return "";
  // Convert nanoseconds to milliseconds
  const milliseconds = Number(nanoSecondsBigInt / 1_000_000n);
  const date = new Date(milliseconds);
  // Use UTC methods to avoid timezone issues when converting back and forth
  const year = date.getUTCFullYear();
  const month = (date.getUTCMonth() + 1).toString().padStart(2, "0");
  const day = date.getUTCDate().toString().padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// Convert YYYY-MM-DD date string to nanoseconds BigInt
function dateToNanoSeconds(dateString: string): bigint | null {
  if (!dateString) return null;
  try {
    // Parse as UTC to avoid timezone shifts
    const date = new Date(dateString + "T00:00:00Z");
    if (isNaN(date.getTime())) return null; // Invalid date string
    // Convert milliseconds since epoch to nanoseconds
    return BigInt(date.getTime()) * 1_000_000n;
  } catch (e) {
    console.error("Error converting date string to nanoseconds:", e);
    return null;
  }
}

// --- Initialization ---

async function init() {
  authClient = await AuthClient.create();
  const isAuthenticated = await authClient.isAuthenticated();

  // Check for invite token in URL
  const urlParams = new URLSearchParams(window.location.search);
  const inviteToken = urlParams.get("invite");
  if (inviteToken) {
    // Clear token from URL
    window.history.replaceState({}, document.title, window.location.pathname);
    // If user is logged in, try accepting directly
    if (isAuthenticated) {
      await handleLoginSuccess(); // Setup actor first
      showAcceptInviteModal(inviteToken);
    } else {
      // Store token and prompt login
      localStorage.setItem("pendingInviteToken", inviteToken);
      loginBtn.click(); // Initiate login, then handle token after success
    }
  } else if (isAuthenticated) {
    await handleLoginSuccess();
  } else {
    // Show login button, hide app
    loginBtn.style.display = "block";
    userInfo.style.display = "none";
    appSection.style.display = "none";
  }

  setupEventListeners();
  loadTheme(); // Load theme preference
}

// --- Authentication ---

async function handleLogin() {
  if (!authClient) return;
  showLoader(true);
  try {
    await authClient.login({
      identityProvider:
        process.env.DFX_NETWORK === "ic"
          ? "https://identity.ic0.app/#authorize"
          : `http://${process.env.INTERNET_IDENTITY_CANISTER_ID}.localhost:4943/#authorize`, // Use env var
      onSuccess: async () => {
        // Check for pending invite token after successful login
        const pendingToken = localStorage.getItem("pendingInviteToken");
        await handleLoginSuccess();
        if (pendingToken) {
          localStorage.removeItem("pendingInviteToken");
          showAcceptInviteModal(pendingToken);
        }
      },
      onError: (error) => {
        showError(`Login Failed: ${error}`);
        showLoader(false);
      },
    });
  } catch (e) {
    showError(`Login initialization failed: ${e}`);
    showLoader(false);
  }
}

async function handleLoginSuccess() {
  if (!authClient) return;
  identity = authClient.getIdentity();

  // --- Create Backend Actor ---
  const agent = new HttpAgent({ identity });
  if (process.env.DFX_NETWORK !== "ic") {
    // Only needed for local development
    await agent.fetchRootKey();
  }
  // Use the generated canister ID from environment variables
  const canisterId = process.env.BUDGET_TRACKER_BACKEND_CANISTER_ID!;
  backendActor = Actor.createActor(backendIdlFactory, { agent, canisterId });
  console.log("Backend Actor created for canister:", canisterId);

  if (!backendActor) {
    showError("Failed to create backend actor.");
    showLoader(false);
    return;
  }

  // --- Fetch User Info & Update UI ---
  try {
    const userResult = await backendActor.whoami();
    if (userResult && userResult.length > 0) {
      const user = userResult[0];
      usernameSpan.textContent = user.username;
      currentUserRole = user.role.hasOwnProperty("Admin") ? "Admin" : "Editor";
      userRoleSpan.textContent = currentUserRole;
      userPrincipalSpan.textContent =
        user.principal.toText().substring(0, 8) + "..."; // Show shortened principal
      userInfo.style.display = "block";
      loginBtn.style.display = "none";
      appSection.style.display = "block"; // Show main app content

      // Show/Hide Admin Panel based on role
      adminPanel.style.display = currentUserRole === "Admin" ? "block" : "none";

      // Load initial data
      await loadAllData();
    } else {
      // This case *shouldn't* happen if initializeAdmin works correctly on first login
      // Or, it means the user was deleted after logging in.
      // Handle potential registration flow or error state here.
      console.warn("User not found in backend after login.");
      // For now, just show login (might indicate an issue)
      await handleLogout(); // Log out if user data isn't found
      showError(
        "Could not retrieve user information. Please try logging in again."
      );
      return; // Stop further execution
    }
  } catch (error: any) {
    showError(`Failed to fetch user info: ${error.message || error}`);
    console.error(error);
    // If whoami fails, logout might be needed
    await handleLogout();
  } finally {
    showLoader(false);
  }
}

async function handleLogout() {
  if (!authClient) return;
  showLoader(true);
  await authClient.logout();
  identity = null;
  backendActor = null;
  currentUserRole = null;

  // Reset UI
  loginBtn.style.display = "block";
  userInfo.style.display = "none";
  appSection.style.display = "none";
  adminPanel.style.display = "none";
  transactionListDiv.innerHTML = ""; // Clear lists
  budgetListDiv.innerHTML = "";
  budgetSummaryDiv.innerHTML = "";
  userListUl.innerHTML = "";
  showError(null); // Clear errors
  showLoader(false);
  // Reset chart
  if (categoryChart) {
    categoryChart.destroy();
    categoryChart = null;
  }
  console.log("User logged out.");
}

// --- Data Loading Functions ---

async function loadAllData() {
  if (!backendActor || !currentUserRole) return;
  showLoader(true);
  try {
    await Promise.all([
      loadTransactions(),
      loadBudgetSummary(),
      loadBudgets(), // Load full budget list for admin
      loadUsers(), // Load users for admin
    ]);
    updateVisualizations(); // Update charts after data is loaded
  } catch (error: any) {
    showError(`Failed to load data: ${error.message || error}`);
    console.error(error);
  } finally {
    showLoader(false);
  }
}

async function loadTransactions(filters: any = {}) {
  if (!backendActor) return;
  //showLoader(true); // Already handled by loadAllData or filter function
  try {
    let transactionsResult;
    const hasFilters = Object.values(filters).some(
      (v) => v !== null && v !== undefined && v !== ""
    );

    if (hasFilters) {
      // Convert filter dates to nanoseconds
      const startNano = filters.startDate
        ? dateToNanoSeconds(filters.startDate)
        : null;
      const endNano = filters.endDate
        ? dateToNanoSeconds(filters.endDate)
        : null;
      // Convert amounts to Int (Backend expects Int)
      const minAmountInt = filters.minAmount
        ? parseInt(filters.minAmount)
        : null;
      const maxAmountInt = filters.maxAmount
        ? parseInt(filters.maxAmount)
        : null;

      // Build optional filter arguments for the backend call
      const backendFilters = {
        startDate: startNano ? [startNano] : [],
        endDate: endNano ? [endNano] : [],
        minAmount: minAmountInt !== null ? [BigInt(minAmountInt)] : [], // Backend expects Int (BigInt)
        maxAmount: maxAmountInt !== null ? [BigInt(maxAmountInt)] : [], // Backend expects Int (BigInt)
        category: filters.category ? [filters.category] : [],
        paymentMethod: filters.paymentMethod ? [filters.paymentMethod] : [],
      };
      transactionsResult = await backendActor.getFilteredTransactions(
        backendFilters.startDate,
        backendFilters.endDate,
        backendFilters.minAmount,
        backendFilters.maxAmount,
        backendFilters.category,
        backendFilters.paymentMethod
      );
    } else {
      transactionsResult = await backendActor.getAllTransactions();
    }

    renderTransactions(transactionsResult);
  } catch (error: any) {
    showError(`Failed to load transactions: ${error.message || error}`);
    console.error(error);
  } finally {
    // showLoader(false);
  }
}

async function loadBudgets() {
  if (!backendActor || currentUserRole !== "Admin") {
    budgetListDiv.innerHTML = ""; // Clear if not admin
    return;
  }
  try {
    const budgetsResult = await backendActor.getBudgets();
    renderBudgets(budgetsResult);
  } catch (error: any) {
    showError(`Failed to load budgets: ${error.message || error}`);
    console.error(error);
  }
}

async function loadBudgetSummary() {
  if (!backendActor) return;
  try {
    const summaryResult = await backendActor.getBudgetSummary();
    renderBudgetSummary(summaryResult);
    // Check for budget notifications after loading summary
    checkBudgetNotifications(summaryResult);
  } catch (error: any) {
    showError(`Failed to load budget summary: ${error.message || error}`);
    console.error(error);
  }
}

async function loadUsers() {
  if (!backendActor || currentUserRole !== "Admin") {
    userListUl.innerHTML = ""; // Clear if not admin
    return;
  }
  try {
    const usersResult = await backendActor.getUsers();
    renderUsers(usersResult);
  } catch (error: any) {
    showError(`Failed to load users: ${error.message || error}`);
    console.error(error);
  }
}

// --- Rendering Functions ---

function renderTransactions(transactions: Array<[bigint, any]>) {
  transactionListDiv.innerHTML = ""; // Clear previous list
  if (transactions.length === 0) {
    transactionListDiv.innerHTML = "<p>No transactions found.</p>";
    return;
  }

  // Sort transactions by date descending (most recent first)
  transactions.sort(([, a], [, b]) => Number(b.date - a.date)); // Convert BigInt diff to Number

  transactions.forEach(([id, tx]) => {
    const item = document.createElement("div");
    item.classList.add("transaction-item");
    const amountClass = tx.amount >= 0 ? "income" : "expense";
    const formattedDate = formatDate(tx.date);
    const amount = Number(tx.amount).toFixed(2); // Format amount

    item.innerHTML = `
             <div class="transaction-details">
                 <span><strong>Date:</strong> ${formattedDate}</span> |
                 <span><strong>Amount:</strong> <span class="${amountClass}">${amount}</span></span> |
                 <span><strong>Category:</strong> ${tx.category}</span> |
                 <span><strong>Method:</strong> ${tx.paymentMethod}</span>
                 ${
                   tx.notes && tx.notes.length > 0 && tx.notes[0]
                     ? ` | <span><strong>Notes:</strong> ${tx.notes[0]}</span>`
                     : ""
                 }
                 <br><small>Owner: ${tx.owner
                   .toText()
                   .substring(0, 8)}...</small>
             </div>
             <div class="transaction-actions">
                 ${
                   currentUserRole === "Admin"
                     ? `<button class="edit-tx-btn" data-id="${id}">Edit</button>`
                     : ""
                 }
                 ${
                   currentUserRole === "Admin"
                     ? `<button class="delete-tx-btn danger" data-id="${id}">Delete</button>`
                     : ""
                 }
             </div>
         `;

    if (currentUserRole === "Admin") {
      item
        .querySelector(".edit-tx-btn")
        ?.addEventListener("click", () => openTransactionModalForEdit(tx));
      item
        .querySelector(".delete-tx-btn")
        ?.addEventListener("click", () => handleDeleteTransaction(id));
    }

    transactionListDiv.appendChild(item);
  });
}

function renderBudgets(budgets: Array<[string, any]>) {
  budgetListDiv.innerHTML = "";
  if (budgets.length === 0) {
    budgetListDiv.innerHTML = "<p>No budgets set.</p>";
    return;
  }
  budgets.sort(([catA], [catB]) => catA.localeCompare(catB)); // Sort by category name

  budgets.forEach(([category, budget]) => {
    const item = document.createElement("div");
    item.classList.add("budget-item");
    item.innerHTML = `
             <span><strong>Category:</strong> ${category}</span>
             <span><strong>Amount:</strong> ${Number(budget.amount).toFixed(
               2
             )}</span>
             <div class="budget-actions">
                 <button class="edit-budget-btn" data-category="${category}" data-amount="${
      budget.amount
    }">Edit</button>
                 <button class="delete-budget-btn danger" data-category="${category}">Delete</button>
             </div>
         `;
    item.querySelector(".edit-budget-btn")?.addEventListener("click", (e) => {
      const btn = e.target as HTMLButtonElement;
      budgetCategoryInput.value = btn.dataset.category || "";
      budgetAmountInput.value = btn.dataset.amount || "";
      budgetCategoryInput.focus(); // Focus on category to edit
    });
    item
      .querySelector(".delete-budget-btn")
      ?.addEventListener("click", () => handleDeleteBudget(category));
    budgetListDiv.appendChild(item);
  });
}

function renderBudgetSummary(summary: Array<[string, bigint, bigint, bigint]>) {
  budgetSummaryDiv.innerHTML = ""; // Clear previous summary
  if (summary.length === 0) {
    budgetSummaryDiv.innerHTML =
      "<p>No budget data available. Set some budgets!</p>";
    return;
  }
  summary.sort(([catA], [catB]) => catA.localeCompare(catB)); // Sort by category name

  const ul = document.createElement("ul");
  summary.forEach(([category, budgetAmount, spentAmount, remainingAmount]) => {
    const li = document.createElement("li");
    const spent = Number(spentAmount); // Is negative or zero
    const budget = Number(budgetAmount);
    const remaining = Number(remainingAmount);
    const percentageSpent = budget > 0 ? (-spent / budget) * 100 : 0;

    li.innerHTML = `
             <strong>${category}:</strong>
             Spent: <span class="${
               spent < 0 ? "expense" : ""
             }">${(-spent).toFixed(2)}</span> /
             Budget: ${budget.toFixed(2)} |
             Remaining: ${remaining.toFixed(2)}
             (${percentageSpent.toFixed(1)}% spent)
         `;
    // Add visual cues for overspending
    if (remaining <= 0 && budget > 0) {
      li.style.color = "var(--danger-color)";
      li.style.fontWeight = "bold";
    } else if (remaining < 100 && budget > 0) {
      li.style.color = "var(--accent-color)"; // Warning color
    }

    ul.appendChild(li);
  });
  budgetSummaryDiv.appendChild(ul);
}

function renderUsers(users: Array<any>) {
  userListUl.innerHTML = "";
  if (users.length === 0) {
    userListUl.innerHTML = "<li>No other users found.</li>";
    return;
  }
  users.sort((a, b) => a.username.localeCompare(b.username)); // Sort by username

  users.forEach((user) => {
    const li = document.createElement("li");
    li.classList.add("user-item");
    const role = user.role.hasOwnProperty("Admin") ? "Admin" : "Editor";
    // Don't allow deleting the primary admin
    const disableRevoke = role === "Admin";

    li.innerHTML = `
             <span>${user.username} (${role})</span>
             <span>${user.principal.toText()}</span>
             <div class="user-actions">
                 <button class="revoke-access-btn danger" data-principal="${user.principal.toText()}" ${
      disableRevoke ? 'disabled title="Cannot revoke Admin"' : ""
    }>Revoke Access</button>
             </div>
         `;
    if (!disableRevoke) {
      li.querySelector(".revoke-access-btn")?.addEventListener("click", () =>
        handleRevokeAccess(user.principal)
      );
    }
    userListUl.appendChild(li);
  });
}

// --- Event Handlers ---

function setupEventListeners() {
  loginBtn.onclick = handleLogin;
  logoutBtn.onclick = handleLogout;
  themeToggleBtn.onclick = toggleTheme;
  addTransactionBtn.onclick = () => openTransactionModalForAdd();
  closeTransactionModalBtn.onclick = () => closeTransactionModal();
  transactionForm.onsubmit = handleTransactionFormSubmit;
  budgetForm.onsubmit = handleBudgetFormSubmit;
  inviteUserBtn.onclick = handleGenerateInvite;
  acceptInviteForm.onsubmit = handleAcceptInviteSubmit;
  applyFiltersBtn.onclick = handleApplyFilters;
  clearFiltersBtn.onclick = handleClearFilters;

  // Close modal if clicking outside the form
  transactionModal.addEventListener("click", (e) => {
    if (e.target === transactionModal) closeTransactionModal();
  });
  acceptInviteModal.addEventListener("click", (e) => {
    if (e.target === acceptInviteModal) closeAcceptInviteModal();
  });
}

function openTransactionModalForAdd() {
  transactionForm.reset(); // Clear form
  transactionIdInput.value = ""; // Ensure no ID is set for adding
  transactionDateInput.value = formatDate(BigInt(Date.now()) * 1_000_000n); // Default to today
  transactionModal.style.display = "flex";
  transactionDateInput.focus();
}

function openTransactionModalForEdit(transaction: any) {
  transactionForm.reset();
  transactionIdInput.value = transaction.id.toString(); // Set the hidden ID
  transactionDateInput.value = formatDate(transaction.date);
  transactionAmountInput.value = Number(transaction.amount).toString(); // Backend amount is Int (BigInt)
  transactionCategoryInput.value = transaction.category;
  transactionPaymentMethodInput.value = transaction.paymentMethod;
  transactionNotesInput.value = transaction.notes?.[0] ?? ""; // Handle optional notes

  transactionModal.style.display = "flex";
  transactionDateInput.focus();
}

function closeTransactionModal() {
  transactionModal.style.display = "none";
  transactionForm.reset();
}

function showAcceptInviteModal(token: string) {
  inviteTokenInput.value = token;
  inviteUsernameInput.value = ""; // Clear username field
  inviteErrorP.style.display = "none"; // Hide previous errors
  acceptInviteModal.style.display = "flex";
  inviteUsernameInput.focus();
}

function closeAcceptInviteModal() {
  acceptInviteModal.style.display = "none";
  acceptInviteForm.reset();
  inviteErrorP.style.display = "none";
}

async function handleTransactionFormSubmit(e: Event) {
  e.preventDefault();
  if (!backendActor) return;

  const id = transactionIdInput.value ? BigInt(transactionIdInput.value) : null; // Use BigInt for ID if editing
  const dateNano = dateToNanoSeconds(transactionDateInput.value);
  const amountStr = transactionAmountInput.value;
  const category = transactionCategoryInput.value.trim();
  const paymentMethod = transactionPaymentMethodInput.value.trim();
  const notes = transactionNotesInput.value.trim();

  if (!dateNano) {
    showError("Invalid date format. Please use YYYY-MM-DD.");
    return;
  }
  if (!amountStr || isNaN(parseFloat(amountStr))) {
    showError("Invalid amount.");
    return;
  }
  if (!category) {
    showError("Category is required.");
    return;
  }
  if (!paymentMethod) {
    showError("Payment Method is required.");
    return;
  }

  // Backend expects Int (BigInt in JS) for amount
  // Important: Decide if you want to store cents. If so, multiply by 100 and store as integer.
  // For simplicity here, we'll parse as float then convert to BigInt (losing sub-cent precision if any)
  // Production apps often store currency as integer cents. Let's assume integer cents for robustness.
  let amountInt: bigint;
  try {
    // Multiply by 100 and round to handle potential decimals, then convert to BigInt
    amountInt = BigInt(Math.round(parseFloat(amountStr) * 100));
    // Divide by 100 when displaying
  } catch {
    showError("Invalid amount format. Please enter a valid number.");
    return;
  }

  showLoader(true);
  showError(null); // Clear previous errors

  try {
    const notesOpt = notes ? [notes] : []; // Optional notes array

    if (id !== null && currentUserRole === "Admin") {
      // Editing existing transaction (Admin only)
      const result = await backendActor.updateTransaction(
        id,
        dateNano,
        amountInt,
        category,
        paymentMethod,
        notesOpt
      );
      if ("Ok" in result) {
        console.log("Transaction updated:", result.Ok);
      } else {
        throw new Error(result.Err);
      }
    } else {
      // Adding new transaction (Admin or Editor)
      const result = await backendActor.addTransaction(
        dateNano,
        amountInt,
        category,
        paymentMethod,
        notesOpt
      );
      if ("Ok" in result) {
        console.log("Transaction added:", result.Ok);
      } else {
        throw new Error(result.Err);
      }
    }

    closeTransactionModal();
    // Refresh relevant data
    await loadTransactions();
    await loadBudgetSummary(); // Update summary after change
    updateVisualizations(); // Update charts
  } catch (error: any) {
    showError(`Failed to save transaction: ${error.message || error}`);
    console.error(error);
  } finally {
    showLoader(false);
  }
}

async function handleDeleteTransaction(id: bigint) {
  if (!backendActor || currentUserRole !== "Admin") return;
  if (!confirm(`Are you sure you want to delete transaction ID ${id}?`)) return;

  showLoader(true);
  showError(null);
  try {
    const result = await backendActor.deleteTransaction(id);
    if ("Ok" in result) {
      console.log("Transaction deleted:", id);
      // Refresh relevant data
      await loadTransactions();
      await loadBudgetSummary();
      updateVisualizations();
    } else {
      throw new Error(result.Err);
    }
  } catch (error: any) {
    showError(`Failed to delete transaction: ${error.message || error}`);
    console.error(error);
  } finally {
    showLoader(false);
  }
}

async function handleBudgetFormSubmit(e: Event) {
  e.preventDefault();
  if (!backendActor || currentUserRole !== "Admin") return;

  const category = budgetCategoryInput.value.trim();
  const amountStr = budgetAmountInput.value;

  if (!category) {
    showError("Budget category is required.");
    return;
  }
  if (!amountStr || isNaN(parseFloat(amountStr)) || parseFloat(amountStr) < 0) {
    showError("Invalid budget amount. Must be a non-negative number.");
    return;
  }

  // Backend expects Nat (BigInt in JS)
  let amountNat: bigint;
  try {
    // Assuming budget amount is also stored in cents
    amountNat = BigInt(Math.round(parseFloat(amountStr) * 100));
    // If budget is whole dollars, just use BigInt(parseInt(amountStr))
  } catch {
    showError("Invalid budget amount format.");
    return;
  }

  showLoader(true);
  showError(null);
  try {
    const result = await backendActor.setBudget(category, amountNat);
    if ("Ok" in result) {
      console.log("Budget set/updated:", result.Ok);
      budgetForm.reset(); // Clear form on success
      // Refresh budget lists
      await loadBudgets();
      await loadBudgetSummary();
    } else {
      throw new Error(result.Err);
    }
  } catch (error: any) {
    showError(`Failed to set budget: ${error.message || error}`);
    console.error(error);
  } finally {
    showLoader(false);
  }
}

async function handleDeleteBudget(category: string) {
  if (!backendActor || currentUserRole !== "Admin") return;
  if (
    !confirm(
      `Are you sure you want to delete the budget for category "${category}"?`
    )
  )
    return;

  showLoader(true);
  showError(null);
  try {
    const result = await backendActor.deleteBudget(category);
    if ("Ok" in result) {
      console.log("Budget deleted:", category);
      // Refresh budget lists
      await loadBudgets();
      await loadBudgetSummary();
    } else {
      throw new Error(result.Err);
    }
  } catch (error: any) {
    showError(`Failed to delete budget: ${error.message || error}`);
    console.error(error);
  } finally {
    showLoader(false);
  }
}

async function handleGenerateInvite() {
  if (!backendActor || currentUserRole !== "Admin") return;

  showLoader(true);
  showError(null);
  inviteLinkDisplay.style.display = "none"; // Hide previous link

  try {
    const result = await backendActor.generateInviteLink();
    if ("Ok" in result) {
      const token = result.Ok;
      const inviteUrl = `${window.location.origin}?invite=${token}`;
      inviteLinkCode.textContent = inviteUrl;
      inviteLinkDisplay.style.display = "block";
      console.log("Invite Link Generated:", inviteUrl);
    } else {
      throw new Error(result.Err);
    }
  } catch (error: any) {
    showError(`Failed to generate invite link: ${error.message || error}`);
    console.error(error);
  } finally {
    showLoader(false);
  }
}

async function handleAcceptInviteSubmit(e: Event) {
  e.preventDefault();
  if (!backendActor) return; // Should have actor if modal is shown while logged in

  const token = inviteTokenInput.value;
  const username = inviteUsernameInput.value.trim();

  if (!token || !username) {
    inviteErrorP.textContent = "Username cannot be empty.";
    inviteErrorP.style.display = "block";
    return;
  }
  if (username.length < 3) {
    inviteErrorP.textContent = "Username must be at least 3 characters.";
    inviteErrorP.style.display = "block";
    return;
  }

  showLoader(true);
  inviteErrorP.style.display = "none";

  try {
    const result = await backendActor.acceptInvite(token, username);
    if ("Ok" in result) {
      const newUser = result.Ok;
      console.log("Invite accepted successfully!", newUser);
      closeAcceptInviteModal();
      // Re-fetch user info to update role/display and reload data
      await handleLoginSuccess();
    } else {
      throw new Error(result.Err);
    }
  } catch (error: any) {
    inviteErrorP.textContent = `Failed to accept invite: ${
      error.message || error
    }`;
    inviteErrorP.style.display = "block";
    console.error(error);
  } finally {
    showLoader(false);
  }
}

async function handleRevokeAccess(principal: any) {
  // Principal type from backend defs
  if (!backendActor || currentUserRole !== "Admin") return;
  const principalText = principal.toText();
  if (
    !confirm(
      `Are you sure you want to revoke access for user ${principalText}? This cannot be undone.`
    )
  )
    return;

  showLoader(true);
  showError(null);
  try {
    const result = await backendActor.revokeAccess(principal);
    if ("Ok" in result) {
      console.log("User access revoked:", principalText);
      await loadUsers(); // Refresh user list
    } else {
      throw new Error(result.Err);
    }
  } catch (error: any) {
    showError(`Failed to revoke access: ${error.message || error}`);
    console.error(error);
  } finally {
    showLoader(false);
  }
}

async function handleApplyFilters() {
  const filters = {
    startDate: filterStartDate.value,
    endDate: filterEndDate.value,
    minAmount: filterMinAmount.value,
    maxAmount: filterMaxAmount.value,
    category: filterCategory.value.trim(),
    paymentMethod: filterPaymentMethod.value.trim(),
  };
  console.log("Applying filters:", filters);
  await loadTransactions(filters);
  updateVisualizations(); // Update charts based on filtered data
}

async function handleClearFilters() {
  filterStartDate.value = "";
  filterEndDate.value = "";
  filterMinAmount.value = "";
  filterMaxAmount.value = "";
  filterCategory.value = "";
  filterPaymentMethod.value = "";
  console.log("Clearing filters");
  await loadTransactions(); // Load all transactions
  updateVisualizations(); // Update charts with all data
}

// --- Theme Toggle ---
function toggleTheme() {
  document.body.classList.toggle("dark-theme");
  const isDarkMode = document.body.classList.contains("dark-theme");
  localStorage.setItem("theme", isDarkMode ? "dark" : "light");
  // Optional: Update chart colors if needed
  if (categoryChart) {
    // You might need to update chart options and call chart.update()
    // based on the new theme colors if they don't automatically adapt.
  }
}

function loadTheme() {
  const savedTheme = localStorage.getItem("theme");
  if (savedTheme === "dark") {
    document.body.classList.add("dark-theme");
  } else {
    document.body.classList.remove("dark-theme"); // Default to light
  }
}

// --- Visualizations (Chart.js) ---

async function updateVisualizations() {
  if (!backendActor) return;

  try {
    // Fetch data needed for charts (use filtered data if applicable)
    // For simplicity, let's re-fetch aggregated data, but ideally,
    // you'd calculate from the already loaded (potentially filtered) transaction list
    // let transactionsToAnalyze = []; // Get transactions from rendered list or re-fetch filtered?
    // For now, just re-fetch all for simplicity of chart data source:
    const allTransactions = await backendActor.getAllTransactions(); // Or use filtered result if stored globally

    // 1. Spending by Category (Pie Chart)
    const spendingByCategory: { [key: string]: number } = {};
    allTransactions.forEach(([, tx]) => {
      if (Number(tx.amount) < 0) {
        // Only expenses
        const category = tx.category;
        const amount = Math.abs(Number(tx.amount) / 100); // Use absolute value in cents, convert to dollars
        spendingByCategory[category] =
          (spendingByCategory[category] || 0) + amount;
      }
    });

    renderCategoryChart(spendingByCategory);

    // 2. Add other charts (e.g., spending over time - Line Chart, by payment method - Bar Chart)
    // Fetch/aggregate data and call corresponding render functions.
  } catch (error: any) {
    showError(`Failed to update visualizations: ${error.message || error}`);
    console.error(error);
  }
}

function renderCategoryChart(data: { [key: string]: number }) {
  const ctx = (
    document.getElementById("categoryChart") as HTMLCanvasElement
  )?.getContext("2d");
  if (!ctx) return;

  const labels = Object.keys(data);
  const values = Object.values(data);

  // Destroy previous chart instance if it exists
  if (categoryChart) {
    categoryChart.destroy();
  }

  categoryChart = new Chart(ctx, {
    type: "pie", // or 'doughnut'
    data: {
      labels: labels,
      datasets: [
        {
          label: "Spending by Category ($)",
          data: values,
          backgroundColor: [
            // Add more colors as needed
            "rgba(255, 99, 132, 0.7)",
            "rgba(54, 162, 235, 0.7)",
            "rgba(255, 206, 86, 0.7)",
            "rgba(75, 192, 192, 0.7)",
            "rgba(153, 102, 255, 0.7)",
            "rgba(255, 159, 64, 0.7)",
            "rgba(99, 255, 132, 0.7)",
          ],
          borderColor: [
            // Optional border
            "rgba(255, 99, 132, 1)",
            "rgba(54, 162, 235, 1)",
            "rgba(255, 206, 86, 1)",
            "rgba(75, 192, 192, 1)",
            "rgba(153, 102, 255, 1)",
            "rgba(255, 159, 64, 1)",
            "rgba(99, 255, 132, 1)",
          ],
          borderWidth: 1,
        },
      ],
    },
    options: {
      responsive: true,
      plugins: {
        legend: {
          position: "top",
          labels: {
            // Adapt legend text color for themes if necessary
            // color: document.body.classList.contains('dark-theme') ? '#f8f9fa' : '#333'
          },
        },
        title: {
          display: true,
          text: "Spending Breakdown by Category",
          // color: document.body.classList.contains('dark-theme') ? '#f8f9fa' : '#333'
        },
      },
    },
  });
}

// --- Browser Notifications ---
async function checkBudgetNotifications(
  summary: Array<[string, bigint, bigint, bigint]>
) {
  if (!("Notification" in window)) {
    console.log("Browser does not support desktop notification");
    return;
  }

  if (Notification.permission === "granted") {
    sendBudgetNotifications(summary);
  } else if (Notification.permission !== "denied") {
    // Ask for permission, but only once or based on user interaction
    // Maybe add a button "Enable Budget Notifications"
    // Notification.requestPermission().then((permission) => {
    //    if (permission === "granted") {
    //        sendBudgetNotifications(summary);
    //    }
    // });
    console.log("Notification permission not granted.");
  }
}

function sendBudgetNotifications(
  summary: Array<[string, bigint, bigint, bigint]>
) {
  summary.forEach(([category, budgetAmount, _spentAmount, remainingAmount]) => {
    const remaining = Number(remainingAmount);
    const budget = Number(budgetAmount);
    const threshold = 100 * 100; // $100 in cents (or adjust based on how you store budget amount)

    if (budget > 0) {
      // Only notify if a budget is set
      if (remaining <= 0) {
        // Check if notification for this category (over budget) was recently shown
        if (!sessionStorage.getItem(`notif_over_${category}`)) {
          new Notification("Budget Exceeded!", {
            body: `You have exceeded your budget for ${category}.`,
            icon: "/favicon.ico", // Optional icon
          });
          sessionStorage.setItem(`notif_over_${category}`, "true"); // Mark as shown this session
          sessionStorage.removeItem(`notif_near_${category}`); // Clear near budget flag
        }
      } else if (remaining * 100 < threshold) {
        // Remaining amount in dollars * 100 < threshold in cents
        // Check if notification for this category (approaching limit) was recently shown
        if (
          !sessionStorage.getItem(`notif_near_${category}`) &&
          !sessionStorage.getItem(`notif_over_${category}`)
        ) {
          new Notification("Budget Alert!", {
            body: `You are approaching your budget limit for ${category}. Remaining: $${(
              remaining / 100
            ).toFixed(2)}.`,
            icon: "/favicon.ico", // Optional icon
          });
          sessionStorage.setItem(`notif_near_${category}`, "true"); // Mark as shown this session
        }
      } else {
        // If budget is healthy again, clear notification flags for this category
        sessionStorage.removeItem(`notif_over_${category}`);
        sessionStorage.removeItem(`notif_near_${category}`);
      }
    }
  });
}

// --- Run Initialization ---
init().catch(console.error);
