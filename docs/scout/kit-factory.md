

# Scout Report - Src 2e9a68f - 2026-12-25

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| bg_kit_factory | Analyzed | 2 | 7 | 0 | 2 | 


Issues found:



- [Unsafe Unwrap](#unsafe-unwrap) (5 results) (Medium)

- [Integer Overflow Or Underflow](#integer-overflow-or-underflow) (2 results) (Critical)

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (2 results) (Medium)

- [Soroban Version](#soroban-version) (2 results) (Enhancement)



## Error Handling



### Unsafe Unwrap

**Impact:** Medium

**Issue:** Unsafe usage of `unwrap`

**Description:** This vulnerability class pertains to the inappropriate usage of the unwrap method in Rust, which is commonly employed for error handling. The unwrap method retrieves the inner value of an Option or Result, but if an error or None occurs, it triggers a panic and crashes the program.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/unsafe-unwrap)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 2 | contracts | lib.rs:76:26 - 76:75 |
| 3 | contracts | lib.rs:91:22 - 91:72 |
| 7 | contracts | lib.rs:108:22 - 108:72 |
| 8 | contracts | lib.rs:120:9 - 120:59 |
| 9 | contracts | lib.rs:124:9 - 124:58 |



## Arithmetic



### Integer Overflow Or Underflow

**Impact:** Critical

**Issue:** Potential for integer arithmetic overflow/underflow. Consider checked, wrapping or saturating arithmetic.

**Description:** An overflow/underflow is typically caught and generates an error. When it is not caught, the operation will result in an inexact result which could lead to serious problems.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/integer-overflow-or-underflow)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | lib.rs:96:52 - 96:59 |


### Incorrect Exponentiation

**Impact:** Critical

**Issue:** '^' It is not an exponential operator. It is a bitwise XOR.

**Description:** '^' It is not an exponential operator. It is a bitwise XOR.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/incorrect-exponentiation)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 4 | contracts | lib.rs:81:9 - 81:20 |



## DoS



### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 5 | contracts | lib.rs:113:21 - 113:30 |


### Dos Unbounded Operation

**Impact:** Medium

**Issue:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided

**Description:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided. This includes loops that do not have a bounded number of iterations, and recursive calls.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unbounded-operation)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 6 | contracts | lib.rs:111:9 - 115:10 |



## Best Practices



### Soroban Version

**Impact:** Enhancement

**Issue:** Use the latest version of Soroban

**Description:** Using a older version of Soroban can be dangerous, as it may have bugs or security issues. Use the latest version available.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/soroban-version)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | lib.rs:1:1 - 1:1 |


### Storage Change Events

**Impact:** Enhancement

**Issue:** Consider emiting an event when storage is modified

**Description:** Emiting an event when storage changes is a good practice to make the contracts more transparent and usable to its clients and observers

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/storage-change-events)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 10 | contracts | lib.rs:73:5 - 73:76 |


