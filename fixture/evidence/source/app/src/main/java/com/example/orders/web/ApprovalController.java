package com.example.orders.web;

import com.example.orders.service.ApprovalService;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;

@Controller
public class ApprovalController {

    private final ApprovalService approvals;

    public ApprovalController(ApprovalService approvals) {
        this.approvals = approvals;
    }

    @GetMapping("/approvals")
    public String queue(@RequestHeader("X-Remote-User") String approver, Model model) {
        model.addAttribute("approver", approver);
        model.addAttribute("orders", approvals.queue());
        return "approvals/queue";
    }

    @PostMapping("/approvals/{id}")
    public String decide(@PathVariable Long id,
                         @RequestHeader("X-Remote-User") String approver,
                         @RequestParam String decision,
                         @RequestParam(required = false) String comment) {
        approvals.decide(id, approver, decision, comment == null || comment.isBlank() ? null : comment);
        return "redirect:/approvals";
    }
}
