import Principal "mo:base/Principal";
import Time "mo:base/Time";
import Nat "mo:base/Nat";
import Text "mo:base/Text";
import Map "mo:base/HashMap"; // Using HashMap for in-memory, switch to TrieMap for stable storage
import StableTrieMap "mo:base/StableTrieMap";
import Result "mo:base/Result";
import Error "mo:base/Error";
import Random "mo:base/Random"; // For invite links (better alternatives exist for production)

actor class BudgetTracker() {

    // --- Types ---

    public type Role = {
        #Admin;
        #Editor;
    };

    public type User = {
        principal : Principal;
        username : Text; // For display, principal is the key
        role : Role;
        joinedAt : Time.Time;
    };

    public type Category = Text;
    public type PaymentMethod = Text;

    public type TransactionId = Nat;
    public type Transaction = {
        id : TransactionId;
        owner : Principal; // Principal who added it
        date : Time.Time; // Nanoseconds since epoch
        amount : Int; // Positive for income, negative for expense
        category : Category;
        paymentMethod : PaymentMethod;
        notes : ?Text; // Optional notes
        createdAt : Time.Time;
        updatedAt : Time.Time;
    };

    public type Budget = {
        category : Category;
        amount : Nat; // Monthly budget amount (always positive)
        updatedAt : Time.Time;
    };

    public type InviteToken = Text;
    public type Invite = {
        token : InviteToken;
        createdBy : Principal; // Admin who created it
        createdAt : Time.Time;
        expiresAt : Time.Time; // Add expiry for better security
        usedBy : ?Principal;
    };

    // --- State (Using StableTrieMap for persistence across upgrades) ---

    stable var users = StableTrieMap.empty<Principal, User>();
    stable var transactions = StableTrieMap.empty<TransactionId, Transaction>();
    stable var budgets = StableTrieMap.empty<Category, Budget>();
    stable var invites = StableTrieMap.empty<InviteToken, Invite>();
    stable var nextTransactionId : TransactionId = 0;
    stable var adminPrincipal : ?Principal = null; // Track the first admin

    // --- Initialization ---
    // Set the first user as Admin. A more robust approach might involve a specific deployer Principal.
    private func initializeAdmin(principal : Principal) {
        if (adminPrincipal == null and users.size() == 0) {
            let newUser : User = {
                principal = principal;
                username = "admin"; // Default username, can be changed later
                role = #Admin;
                joinedAt = Time.now();
            };
            users.put(principal, newUser);
            adminPrincipal := ?principal;
            Debug.print("Admin initialized: " # Principal.toText(principal));
        };
    };

    // --- Helpers ---

    private func isAdmin(principal : Principal) : Bool {
        match (users.get(principal)) {
            case (?user) { user.role == #Admin };
            case null { false };
        };
    };

    private func isEditorOrAdmin(principal : Principal) : Bool {
        match (users.get(principal)) {
            case (?user) { user.role == #Admin or user.role == #Editor };
            case null { false };
        };
    };

    private func assertAdmin() {
        let callerPrincipal = caller();
        if (not isAdmin(callerPrincipal)) {
            throw Error.reject("Access Denied: Admin role required.");
        };
    };

     private func assertEditorOrAdmin() {
        let callerPrincipal = caller();
         initializeAdmin(callerPrincipal); // Ensure first user is admin if not set
         if (not isEditorOrAdmin(callerPrincipal)) {
            throw Error.reject("Access Denied: Editor or Admin role required.");
        };
    };

    private func generateRandomToken() : InviteToken {
        // CAUTION: mo:base/Random is pseudo-random and NOT cryptographically secure.
        // For production, use a more robust method, potentially involving external randomness or IC randomness beacon.
        let bytes = Random.blob(); // Generate 32 random bytes
        Text.join("", Array.init<Text>(32, func(i) { Nat8.toHex(bytes[i]) })) // Simple hex encoding
    };

    // --- Queries (Read-only) ---

    // Get current user's info and role
    public query func whoami() : async ?User {
       let principal = caller();
       initializeAdmin(principal); // Lazy initialization of first admin
       return users.get(principal);
    };

    // Get a specific transaction by ID
    public query func getTransaction(id : TransactionId) : async ?Transaction {
        assertEditorOrAdmin();
        return transactions.get(id);
    };

    // Get all transactions (potentially large, consider pagination for production)
    public query func getAllTransactions() : async [(TransactionId, Transaction)] {
        assertEditorOrAdmin();
        // Convert StableTrieMap iterator to Array
        var result : [(TransactionId, Transaction)] = [];
        for ((id, tx) in transactions.entries()) {
             result := [(id, tx), ...result]; // Prepend for newest first (or sort later)
        };
        // Consider sorting by date here if needed
        return result;
    };

    // Filter transactions (basic example)
    public query func getFilteredTransactions(
        startDate : ?Time.Time,
        endDate : ?Time.Time,
        minAmount : ?Int,
        maxAmount : ?Int,
        category : ?Category,
        paymentMethod : ?PaymentMethod
    ) : async [(TransactionId, Transaction)] {
        assertEditorOrAdmin();

        var filtered : [(TransactionId, Transaction)] = [];
        for ((id, tx) in transactions.entries()) {
            var include = true;

            if (include and startDate != null and tx.date < ?startDate) { include := false; };
            if (include and endDate != null and tx.date > ?endDate) { include := false; };
            if (include and minAmount != null and tx.amount < ?minAmount) { include := false; };
            if (include and maxAmount != null and tx.amount > ?maxAmount) { include := false; };
            if (include and category != null and tx.category != ?category) { include := false; };
            if (include and paymentMethod != null and tx.paymentMethod != ?paymentMethod) { include := false; };

            if (include) {
                filtered := [(id, tx), ...filtered]; // Prepend or sort later
            };
        };
        // Consider sorting by date here
        return filtered;
    };


    // Get all set budgets
    public query func getBudgets() : async [(Category, Budget)] {
        assertEditorOrAdmin();
        var result : [(Category, Budget)] = [];
        for ((cat, budget) in budgets.entries()) {
             result := [(cat, budget), ...result];
        };
        return result;
    };

    // Get budget summary (spent vs budget for current month)
    // Note: This is a simplified version. A real app would need more robust date handling.
    public query func getBudgetSummary() : async [(Category, Nat, Int, Nat)] { // Category, Budget Amount, Amount Spent this Month, Remaining
        assertEditorOrAdmin();

        // Simplification: Get start of current month (approximate)
        // Proper date/time library needed for accurate month boundaries across timezones/leap years.
        let now = Time.now();
        // Approximation: Calculate nanoseconds in ~30 days for a rough monthly window.
        let approxMonthNanos : Nat = 30 * 24 * 60 * 60 * 1_000_000_000; // Very rough!
        let startOfMonthApprox = Time.fromNatNs( Nat.max(0, now - approxMonthNanos) ); // Don't go below zero

        var spending = Map.HashMap<Category, Int>(0, Text.equal, Text.hash);

        // Aggregate spending for the approximate current month
        for ((_, tx) in transactions.entries()) {
             if (tx.date >= startOfMonthApprox and tx.amount < 0) { // Only expenses count against budget
                let currentSpending = spending.get(tx.category) ?? 0;
                spending.put(tx.category, currentSpending + tx.amount); // Amount is negative
            };
        };

        var summary : [(Category, Nat, Int, Nat)] = [];
        for ((cat, budget) in budgets.entries()) {
            let spent = spending.get(cat) ?? 0; // spent is negative or zero
            let remaining : Nat = if ((-spent) >= budget.amount) { 0 } else { budget.amount - Nat.fromInt(-spent) }; // Calculate positive remaining amount
            summary := [(cat, budget.amount, spent, remaining), ...summary];
        };

        return summary;
    };

    // Get list of users (Admin only)
    public query func getUsers() : async [User] {
        assertAdmin();
         var result : [User] = [];
        for ((_, user) in users.entries()) {
             result := [user, ...result];
        };
        return result;
    };

    // --- Updates (Modify state) ---

    // Add a new transaction (Admin or Editor)
    public func addTransaction(
        date : Time.Time,
        amount : Int,
        category : Category,
        paymentMethod : PaymentMethod,
        notes : ?Text
    ) : async Result.Result<Transaction, Text> {
        assertEditorOrAdmin();
        let callerPrincipal = caller();
        let now = Time.now();
        let newId = nextTransactionId;

        if (Text.size(category) == 0) { return Result.Err("Category cannot be empty."); };
        if (Text.size(paymentMethod) == 0) { return Result.Err("Payment Method cannot be empty."); };

        let newTransaction : Transaction = {
            id = newId;
            owner = callerPrincipal;
            date = date;
            amount = amount;
            category = category;
            paymentMethod = paymentMethod;
            notes = notes;
            createdAt = now;
            updatedAt = now;
        };

        transactions.put(newId, newTransaction);
        nextTransactionId += 1;
        Debug.print("Transaction added: ID " # Nat.toText(newId));
        return Result.Ok(newTransaction);
    };

    // Update an existing transaction (Admin only)
    public func updateTransaction(
        id : TransactionId,
        date : Time.Time,
        amount : Int,
        category : Category,
        paymentMethod : PaymentMethod,
        notes : ?Text
    ) : async Result.Result<Transaction, Text> {
        assertAdmin();
        let callerPrincipal = caller();
        let now = Time.now();

        if (Text.size(category) == 0) { return Result.Err("Category cannot be empty."); };
        if (Text.size(paymentMethod) == 0) { return Result.Err("Payment Method cannot be empty."); };

        switch(transactions.get(id)) {
            case (null) { return Result.Err("Transaction not found."); };
            case (?oldTransaction) {
                 // Optional: Check if caller owns the transaction or is admin
                 // if (oldTransaction.owner != callerPrincipal and not isAdmin(callerPrincipal)) {
                 //    return Result.Err("Permission denied to update this transaction.");
                 // };

                 let updatedTransaction : Transaction = {
                     ...oldTransaction; // Spread operator to copy existing fields
                     date = date;
                     amount = amount;
                     category = category;
                     paymentMethod = paymentMethod;
                     notes = notes;
                     updatedAt = now;
                 };
                 transactions.put(id, updatedTransaction);
                 Debug.print("Transaction updated: ID " # Nat.toText(id));
                 return Result.Ok(updatedTransaction);
            };
        };
    };

    // Delete a transaction (Admin only)
    public func deleteTransaction(id : TransactionId) : async Result.Result<Null, Text> {
        assertAdmin();
        let callerPrincipal = caller();

         switch(transactions.get(id)) {
            case (null) { return Result.Err("Transaction not found."); };
            case (?tx) {
                // Optional: Check ownership if needed
                // if (tx.owner != callerPrincipal and not isAdmin(callerPrincipal)) {
                //    return Result.Err("Permission denied to delete this transaction.");
                // };
                transactions.delete(id);
                Debug.print("Transaction deleted: ID " # Nat.toText(id));
                return Result.Ok(null);
            };
         };
    };

    // Set or update a budget for a category (Admin only)
    public func setBudget(category : Category, amount : Nat) : async Result.Result<Budget, Text> {
        assertAdmin();
        if (Text.size(category) == 0) { return Result.Err("Category cannot be empty."); };

        let now = Time.now();
        let newBudget : Budget = {
            category = category;
            amount = amount;
            updatedAt = now;
        };
        budgets.put(category, newBudget);
        Debug.print("Budget set for category '" # category # "': " # Nat.toText(amount));
        return Result.Ok(newBudget);
    };

    // Delete a budget for a category (Admin only)
     public func deleteBudget(category : Category) : async Result.Result<Null, Text> {
        assertAdmin();
        if (budgets.get(category) == null) {
             return Result.Err("Budget for this category not found.");
        };
        budgets.delete(category);
         Debug.print("Budget deleted for category '" # category # "'");
        return Result.Ok(null);
    };

    // --- User Management (Admin) ---

    // Generate an invite link/token (Admin only)
    public func generateInviteLink() : async Result.Result<InviteToken, Text> {
        assertAdmin();
        let callerPrincipal = caller();
        let now = Time.now();
        // Set expiry (e.g., 24 hours)
        let expiryNanos : Nat = 24 * 60 * 60 * 1_000_000_000;
        let expiresAt = Time.fromNatNs(now + expiryNanos);

        var token : InviteToken;
        var attempts = 0;
        // Ensure token uniqueness (highly unlikely collision with good randomness)
        repeat {
            if (attempts > 10) { return Result.Err("Failed to generate unique invite token."); };
            token := generateRandomToken();
            attempts += 1;
        } while (invites.get(token) != null);


        let newInvite : Invite = {
            token = token;
            createdBy = callerPrincipal;
            createdAt = now;
            expiresAt = expiresAt;
            usedBy = null;
        };

        invites.put(token, newInvite);
        Debug.print("Invite token generated: " # token);
        return Result.Ok(token);
    };

    // Accept an invite (Anyone with a valid token, becomes Editor)
    public func acceptInvite(token : InviteToken, username : Text) : async Result.Result<User, Text> {
        let callerPrincipal = caller();
        let now = Time.now();

        // Check if user already exists
        if (users.get(callerPrincipal) != null) {
             return Result.Err("You are already registered.");
        };

         // Validate username
        if (Text.size(username) < 3) { return Result.Err("Username must be at least 3 characters long."); };
         // Could add checks for username uniqueness if desired

        switch (invites.get(token)) {
            case (null) { return Result.Err("Invalid or expired invite token."); };
            case (?invite) {
                if (invite.usedBy != null) { return Result.Err("Invite token already used."); };
                if (now > invite.expiresAt) {
                    // Optional: Clean up expired token
                    invites.delete(token);
                    return Result.Err("Invite token has expired.");
                };

                // Mark invite as used
                let updatedInvite : Invite = { ...invite; usedBy = ?callerPrincipal };
                invites.put(token, updatedInvite);

                // Create new Editor user
                let newUser : User = {
                    principal = callerPrincipal;
                    username = username; // Use provided username
                    role = #Editor;
                    joinedAt = now;
                };
                users.put(callerPrincipal, newUser);
                Debug.print("Invite accepted by " # Principal.toText(callerPrincipal) # " with username " # username);
                return Result.Ok(newUser);
            };
        };
    };

    // Revoke access for a user (Admin only)
    public func revokeAccess(userPrincipal : Principal) : async Result.Result<Null, Text> {
        assertAdmin();
        let callerPrincipal = caller();

        if (userPrincipal == callerPrincipal) { return Result.Err("Admin cannot revoke their own access."); };
        if (users.get(userPrincipal) == null) { return Result.Err("User not found."); };

        users.delete(userPrincipal);
        // Optional: Invalidate any invites created by this user if needed
        // Optional: Reassign transactions owned by this user if needed, or mark as orphaned

        Debug.print("Access revoked for user: " # Principal.toText(userPrincipal));
        return Result.Ok(null);
    };
};