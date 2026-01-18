import Principal "mo:base/Principal";
import Time "mo:base/Time";
import Nat "mo:base/Nat";
import Nat8 "mo:base/Nat8";
import Text "mo:base/Text";
import Map "mo:base/HashMap";
import StableTrieMap "mo:base/StableTrieMap";
import Result "mo:base/Result";
import Error "mo:base/Error";
import Random "mo:base/Random";
import Debug "mo:base/Debug";
import Array "mo:base/Array";
import Option "mo:base/Option";
import Iter "mo:base/Iter";
import Order "mo:base/Order";

persistent actor class BudgetTracker {

    // --- Types ---

    type Role = {
        #Admin;
        #Editor;
    };

    type User = {
        principal : Principal;
        username : Text;
        role : Role;
        joinedAt : Time.Time;
    };

    type Category = Text;
    type PaymentMethod = Text;

    type TransactionId = Nat;
    type Transaction = {
        id : TransactionId;
        owner : Principal;
        date : Time.Time;
        amount : Int;
        category : Category;
        paymentMethod : PaymentMethod;
        notes : ?Text; // Optional notes
        createdAt : Time.Time;
        updatedAt : Time.Time;
    };

    type Budget = {
        category : Category;
        amount : Nat; // Monthly budget amount (always positive, store as cents)
        updatedAt : Time.Time;
    };

    type InviteToken = Text;
    type Invite = {
        token : InviteToken;
        createdBy : Principal; // Admin who created it
        createdAt : Time.Time;
        expiresAt : Time.Time; // Add expiry for better security
        usedBy : ?Principal;
    };

    // --- State (Using StableTrieMap for persistence across upgrades) ---

    var users : StableTrieMap<Principal, User> = StableTrieMap.empty();
    var transactions = StableTrieMap.empty<TransactionId, Transaction>();
    var budgets = StableTrieMap.empty<Category, Budget>();
    var invites = StableTrieMap.empty<InviteToken, Invite>();
    var nextTransactionId : TransactionId = 0;
    var adminPrincipal : ?Principal = null; // Track the first admin

    // --- Initialization ---
    // Set the first user as Admin. A more robust approach might involve a specific deployer Principal.
    func initializeAdmin(principal : Principal) {
        // Only initialize if no admin is set AND no users exist yet
        if (adminPrincipal == null and users.size() == 0) {
            let newUser : User = {
                principal = principal;
                username = "admin"; // Default display username for the first admin
                role = #Admin;
                joinedAt = Time.now();
            };
            users.put(principal, newUser);
            adminPrincipal := ?principal; // Set the admin principal
            Debug.print("Admin initialized: " # Principal.toText(principal));
        };
    };

    // --- Helpers ---

    // Checks if a given principal has the Admin role
    func isAdmin(principal : Principal) : Bool {
        switch (users.get(principal)) {
            case (?user) { user.role == #Admin };
            case null { false };
        };
    };

    // Checks if a given principal has either Editor or Admin role
    func isEditorOrAdmin(principal : Principal) : Bool {
        switch (users.get(principal)) {
            case (?user) { user.role == #Admin or user.role == #Editor };
            case null { false };
        };
    };

    // Rejects the call if the caller is not an Admin
    func assertAdmin() {
        let callerPrincipal = caller();
        // Ensure admin is initialized if needed (should happen on first interaction)
        initializeAdmin(callerPrincipal);
        if (not isAdmin(callerPrincipal)) {
            throw Error.reject("Access Denied: Admin role required.");
        };
    };

    // Rejects the call if the caller is not an Editor or Admin
    func assertEditorOrAdmin() {
        let callerPrincipal = caller();
        // Ensure admin is initialized if needed (important for the very first call)
        initializeAdmin(callerPrincipal);
        // Now check if the caller (who might be the newly initialized admin or another user) has the required role
        if (not isEditorOrAdmin(callerPrincipal)) {
            throw Error.reject("Access Denied: Editor or Admin role required.");
        };
    };

    // Generates a pseudo-random token (NOT CRYPTOGRAPHICALLY SECURE for production)
    func generateRandomToken() : InviteToken {
        let bytes = Random.blob(); // Generate 32 pseudo-random bytes
        // Convert bytes to hex string
        Text.join("", Array.map<Nat8, Text>(bytes, Nat8.toHex));
    };

    // --- Queries (Read-only) ---

    // Get current calling user's info and role
    query func whoami() : async ?User {
        let principal = caller();
        // Attempt to initialize admin if this is the very first interaction
        initializeAdmin(principal);
        // Return the user record if it exists
        return users.get(principal);
    };

    // Get a specific transaction by ID (Editor or Admin)
    query func getTransaction(id : TransactionId) : async ?Transaction {
        assertEditorOrAdmin();
        return transactions.get(id);
    };

    // Get all transactions, sorted by date descending (Editor or Admin)
    query func getAllTransactions() : async [(TransactionId, Transaction)] {
        assertEditorOrAdmin();

        // Convert map entries to an array
        var result : [(TransactionId, Transaction)] = Iter.toArray(transactions.entries());

        // Sort the array by the 'date' field (Time.Time), newest first
        result := Array.sort<(TransactionId, Transaction)>(
            result,
            func((_, aTx), (_, bTx)) {
                // Time.Time values can be compared directly
                if (aTx.date > bTx.date) { return Order.Lt } // aTx is newer, so it comes before bTx (Lt)
                else if (aTx.date < bTx.date) { return Order.Gt } // aTx is older, so it comes after bTx (Gt)
                else { return Order.Eq }; // Dates are equal
            },
        );

        return result;
    };

    // Filter transactions based on criteria (Editor or Admin)
    query func getFilteredTransactions(
        startDate : ?Time.Time,
        endDate : ?Time.Time,
        minAmount : ?Int,
        maxAmount : ?Int,
        category : ?Category,
        paymentMethod : ?PaymentMethod,
    ) : async [(TransactionId, Transaction)] {
        assertEditorOrAdmin();

        var filtered : [(TransactionId, Transaction)] = [];
        for ((id, tx) in transactions.entries()) {
            var include = true;

            // Check each filter condition using Option.isSome/get for safety
            if (Option.isSome(startDate) and tx.date < Option.get(startDate)) {
                include := false;
            };
            if (include and Option.isSome(endDate) and tx.date > Option.get(endDate)) {
                include := false;
            };
            if (include and Option.isSome(minAmount) and tx.amount < Option.get(minAmount)) {
                include := false;
            }; // Amount comparison (cents)
            if (include and Option.isSome(maxAmount) and tx.amount > Option.get(maxAmount)) {
                include := false;
            }; // Amount comparison (cents)
            if (include and Option.isSome(category) and tx.category != Option.get(category)) {
                include := false;
            };
            if (include and Option.isSome(paymentMethod) and tx.paymentMethod != Option.get(paymentMethod)) {
                include := false;
            };

            if (include) {
                // Prepend to the list (builds in reverse order)
                filtered := Array.append([(id, tx)], filtered);
            };
        };

        // Optionally sort the filtered list by date here if consistent order is needed
        // filtered := Array.sort(...); // Similar sort as in getAllTransactions

        return filtered;
    };

    // Get all set budgets (Editor or Admin)
    query func getBudgets() : async [(Category, Budget)] {
        assertEditorOrAdmin();
        var result : [(Category, Budget)] = [];
        for ((cat, budget) in budgets.entries()) {
            // Prepend to the list
            result := Array.append([(cat, budget)], result);
        };
        // Sort alphabetically by category for consistent UI display
        result := Array.sort<(Category, Budget)>(
            result,
            func((catA, _), (catB, _)) {
                Text.compare(catA, catB) // Use Text.compare for alphabetical order
            },
        );
        return result;
    };

    // Get budget summary for the approximate current month (Editor or Admin)
    query func getBudgetSummary() : async [(Category, Nat, Int, Nat)] {
        // Returns: [(Category, Budget Amount (cents), Amount Spent this Month (cents, negative), Remaining (cents))]
        assertEditorOrAdmin();

        let now = Time.now();
        // Rough approximation of 30 days in nanoseconds
        let approxMonthNanos : Nat = 30 * 24 * 60 * 60 * 1_000_000_000;
        // Calculate approximate start of the month (ensure non-negative time)
        let startOfMonthApprox : Time.Time = Time.fromNatNs(if (now < approxMonthNanos) { 0 } else { now - approxMonthNanos });

        // Use a HashMap to aggregate spending per category for the period
        var spending = Map.HashMap<Category, Int>(0, Text.equal, Text.hash);

        for ((_, tx) in transactions.entries()) {
            // Check if transaction is within the time window and is an expense
            if (tx.date >= startOfMonthApprox and tx.amount < 0) {
                let currentSpending = Option.get(spending.get(tx.category), 0); // Get current spending or 0
                spending.put(tx.category, currentSpending + tx.amount); // Add negative amount
            };
        };

        var summary : [(Category, Nat, Int, Nat)] = [];
        for ((cat, budget) in budgets.entries()) {
            let spent = Option.get(spending.get(cat), 0); // Get spent amount or 0
            // Calculate remaining budget (in cents)
            let remaining : Nat = if ((-spent) >= budget.amount) {
                0 // Spent more than or equal to budget
            } else {
                // Nat.fromInt requires non-negative input; -spent is non-negative
                budget.amount - Nat.fromInt(-spent);
            };
            // Prepend to the list
            summary := Array.append([(cat, budget.amount, spent, remaining)], summary);
        };

        // Sort alphabetically by category for consistent UI display
        summary := Array.sort<(Category, Nat, Int, Nat)>(
            summary,
            func((catA, _, _, _), (catB, _, _, _)) {
                Text.compare(catA, catB);
            },
        );

        return summary;
    };

    // Get list of all registered users (Admin only)
    query func getUsers() : async [User] {
        assertAdmin();
        var result : [User] = [];
        for ((_, user) in users.entries()) {
            // Prepend to the list
            result := Array.append([user], result);
        };
        // Sort alphabetically by username for consistent UI display
        result := Array.sort<User>(
            result,
            func(userA, userB) {
                Text.compare(userA.username, userB.username);
            },
        );
        return result;
    };

    // --- Updates (Modify state) ---

    // Add a new transaction (Editor or Admin)
    // Amount should be provided in cents
    func addTransaction(
        date : Time.Time,
        amount : Int, // In cents
        category : Category,
        paymentMethod : PaymentMethod,
        notes : ?Text,
    ) : async Result.Result<Transaction, Text> {
        assertEditorOrAdmin();
        let callerPrincipal = caller();
        let now = Time.now();
        let newId = nextTransactionId;

        // Basic validation
        if (Text.size(category) == 0) {
            return Result.Err("Category cannot be empty.");
        };
        if (Text.size(paymentMethod) == 0) {
            return Result.Err("Payment Method cannot be empty.");
        };

        let newTransaction : Transaction = {
            id = newId;
            owner = callerPrincipal;
            date = date;
            amount = amount; // Store amount in cents
            category = category;
            paymentMethod = paymentMethod;
            notes = notes;
            createdAt = now;
            updatedAt = now;
        };

        transactions.put(newId, newTransaction);
        nextTransactionId += 1; // Increment for the next transaction
        Debug.print("Transaction added: ID " # Nat.toText(newId));
        return Result.Ok(newTransaction);
    };

    // Update an existing transaction (Admin only)
    // Amount should be provided in cents
    func updateTransaction(
        id : TransactionId,
        date : Time.Time,
        amount : Int, // In cents
        category : Category,
        paymentMethod : PaymentMethod,
        notes : ?Text,
    ) : async Result.Result<Transaction, Text> {
        assertAdmin();
        let now = Time.now();

        // Basic validation
        if (Text.size(category) == 0) {
            return Result.Err("Category cannot be empty.");
        };
        if (Text.size(paymentMethod) == 0) {
            return Result.Err("Payment Method cannot be empty.");
        };

        // Check if transaction exists
        switch (transactions.get(id)) {
            case (null) { return Result.Err("Transaction not found.") };
            case (?oldTransaction) {
                // Permission checks could be added here (e.g., allow editing only own transactions)

                // Create the updated record by explicitly listing all fields
                // This is the Motoko way, as there's no direct spread operator for records.
                let updatedTransaction : Transaction = {
                    id = oldTransaction.id; // Keep original ID
                    owner = oldTransaction.owner; // Keep original owner
                    createdAt = oldTransaction.createdAt; // Keep original creation time
                    // ---- Update the provided fields ----
                    date = date;
                    amount = amount; // Store updated amount in cents
                    category = category;
                    paymentMethod = paymentMethod;
                    notes = notes;
                    updatedAt = now; // Update modification time
                    // ------------------------------------
                };

                transactions.put(id, updatedTransaction); // Overwrite the old record
                Debug.print("Transaction updated: ID " # Nat.toText(id));
                return Result.Ok(updatedTransaction);
            };
        };
    };

    // Delete a transaction (Admin only)
    func deleteTransaction(id : TransactionId) : async Result.Result<Null, Text> {
        assertAdmin();

        // Check if transaction exists before deleting
        switch (transactions.get(id)) {
            case (null) { return Result.Err("Transaction not found.") };
            case (?_tx) {
                // Use wildcard if the transaction data isn't needed
                transactions.delete(id); // Remove the transaction
                Debug.print("Transaction deleted: ID " # Nat.toText(id));
                return Result.Ok(null); // Indicate success with no data
            };
        };
    };

    // Set or update a budget for a category (Admin only)
    // Amount should be provided in cents
    func setBudget(category : Category, amount : Nat) : async Result.Result<Budget, Text> {
        assertAdmin();
        if (Text.size(category) == 0) {
            return Result.Err("Category cannot be empty.");
        };
        // Amount (Nat) must be non-negative, no need for explicit check < 0

        let now = Time.now();
        let newBudget : Budget = {
            category = category;
            amount = amount; // Store amount in cents
            updatedAt = now;
        };
        budgets.put(category, newBudget); // Add or overwrite budget for the category
        Debug.print("Budget set for category '" # category # "': " # Nat.toText(amount));
        return Result.Ok(newBudget);
    };

    // Delete a budget for a category (Admin only)
    func deleteBudget(category : Category) : async Result.Result<Null, Text> {
        assertAdmin();
        // Check if budget exists before deleting
        if (budgets.get(category) == null) {
            return Result.Err("Budget for this category not found.");
        };
        budgets.delete(category); // Remove the budget
        Debug.print("Budget deleted for category '" # category # "'");
        return Result.Ok(null);
    };

    // --- User Management (Admin) ---

    // Generate an invite link/token (Admin only)
    func generateInviteLink() : async Result.Result<InviteToken, Text> {
        assertAdmin();
        let callerPrincipal = caller();
        let now = Time.now();
        // Set expiry time (e.g., 24 hours from now)
        let expiryNanos : Nat = 24 * 60 * 60 * 1_000_000_000;
        let expiresAt = Time.fromNatNs(now + expiryNanos);

        var token : InviteToken = ""; // Initialize token variable
        var attempts = 0;
        let maxAttempts = 10; // Limit attempts to avoid infinite loop

        // Loop to find a unique token (pseudo-random, collision unlikely but possible)
        // Using a simple loop structure
        loop {
            if (attempts >= maxAttempts) {
                return Result.Err("Failed to generate unique invite token after multiple attempts.");
            };
            let generated = generateRandomToken();

            if (invites.get(generated) == null) {
                token := generated; // Assign the unique token
                return;
            };
            attempts += 1;
        };

        // Create the invite record
        let newInvite : Invite = {
            token = token;
            createdBy = callerPrincipal;
            createdAt = now;
            expiresAt = expiresAt;
            usedBy = null; // Initially not used
        };

        invites.put(token, newInvite); // Store the new invite
        Debug.print("Invite token generated: " # token);
        return Result.Ok(token);
    };

    // Accept an invite (Anyone with a valid token, becomes Editor)
    func acceptInvite(token : InviteToken, username : Text) : async Result.Result<User, Text> {
        let callerPrincipal = caller();
        let now = Time.now();

        // Check if the caller is already a registered user
        if (users.get(callerPrincipal) != null) {
            return Result.Err("You are already registered.");
        };
        // Validate the desired username
        if (Text.size(username) < 3) {
            return Result.Err("Username must be at least 3 characters long.");
        };
        // Optional: Add check for username uniqueness if desired
        // for ((_, user) in users.entries()) {
        //     if (user.username == username) { return Result.Err("Username already taken."); }
        // }

        // Check the status of the invite token
        switch (invites.get(token)) {
            case (null) {
                return Result.Err("Invalid or expired invite token.");
            }; // Token doesn't exist
            case (?invite) {
                // Check if the token has already been used
                if (invite.usedBy != null) {
                    return Result.Err("Invite token already used.");
                };
                // Check if the token has expired
                if (now > invite.expiresAt) {
                    invites.delete(token); // Remove the expired token
                    return Result.Err("Invite token has expired.");
                };

                // Mark the invite as used by the current caller
                // Create the updated record explicitly listing all fields
                let updatedInvite : Invite = {
                    token = invite.token; // Keep original token
                    createdBy = invite.createdBy; // Keep original creator
                    createdAt = invite.createdAt; // Keep original creation time
                    expiresAt = invite.expiresAt; // Keep original expiry
                    usedBy = ?callerPrincipal; // Mark as used by this principal
                };
                invites.put(token, updatedInvite); // Update the invite record

                // Create the new user record with the Editor role
                let newUser : User = {
                    principal = callerPrincipal;
                    username = username;
                    role = #Editor;
                    joinedAt = now;
                };
                users.put(callerPrincipal, newUser); // Add the new user

                Debug.print("Invite accepted by " # Principal.toText(callerPrincipal) # " with username " # username);
                return Result.Ok(newUser); // Return the newly created user info
            };
        };
    };

    // Revoke access for a user (Admin only)
    func revokeAccess(userPrincipal : Principal) : async Result.Result<Null, Text> {
        assertAdmin(); // Ensure caller is Admin
        let callerPrincipal = caller(); // Get the admin's principal

        // Prevent Admin from revoking their own access
        if (userPrincipal == callerPrincipal) {
            return Result.Err("Admin cannot revoke their own access.");
        };
        // Check if the target user actually exists
        if (users.get(userPrincipal) == null) {
            return Result.Err("User not found.");
        };

        // Remove the user from the system
        users.delete(userPrincipal);
        // Optional considerations:
        // - Invalidate invites created *by* the revoked user?
        // - Reassign or orphan transactions/data owned *by* the revoked user?

        Debug.print("Access revoked for user: " # Principal.toText(userPrincipal));
        return Result.Ok(null); // Indicate success
    };
};
