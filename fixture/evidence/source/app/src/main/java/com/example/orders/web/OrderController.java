package com.example.orders.web;

import com.example.orders.domain.PurchaseOrder;
import com.example.orders.repository.PurchaseOrderRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Controller;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.server.ResponseStatusException;

@Controller
public class OrderController {

    private final PurchaseOrderRepository orders;

    public OrderController(PurchaseOrderRepository orders) {
        this.orders = orders;
    }

    @GetMapping("/orders")
    @Transactional(readOnly = true)
    public String list(@RequestParam(name = "status", required = false) String status, Model model) {
        boolean filtered = status != null && !status.isBlank();
        model.addAttribute("orders", filtered
                ? orders.findByStatusOrderByOrderNumber(status)
                : orders.findAllByOrderByOrderNumber());
        model.addAttribute("status", filtered ? status : "");
        return "orders/list";
    }

    @GetMapping("/orders/{id}")
    @Transactional(readOnly = true)
    public String detail(@PathVariable Long id, Model model) {
        model.addAttribute("order", find(id));
        return "orders/detail";
    }

    @PostMapping("/orders/{id}/submit")
    @Transactional
    public String submit(@PathVariable Long id) {
        PurchaseOrder order = find(id);
        if (!"DRAFT".equals(order.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Only a draft order can be submitted");
        }
        order.setStatus("SUBMITTED");
        return "redirect:/orders/" + id;
    }

    private PurchaseOrder find(Long id) {
        return orders.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No such order"));
    }
}
